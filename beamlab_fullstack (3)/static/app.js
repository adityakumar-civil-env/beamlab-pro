(function () {
      const USERS_KEY = 'beamlab_users_v3', SESSION_KEY = 'beamlab_session_v3', HIST_PREFIX = 'beamlab_hist_v3_', THEME_KEY = 'beamlab_theme_v3';
      let memUsers = {}, memHist = {}, currentUser = null, lastResults = null, charts = { sfd: null, bmd: null, def: null };
      let pointLoads = [{ id: 'pl_1', magnitude: 35, position: 2.0 }, { id: 'pl_2', magnitude: 25, position: 4.5 }];
      let udls = [{ id: 'udl_1', intensity: 12, start: 0.0, end: 6.0 }];

      const safeGet = (k, fb) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch (e) { return fb; } };
      const safeSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
      const getUsers = () => { const u = safeGet(USERS_KEY, null); return (u && typeof u === 'object') ? u : memUsers; };
      const saveUsers = (u) => { memUsers = u; safeSet(USERS_KEY, u); };
      const getHistory = (e) => { const h = safeGet(HIST_PREFIX + e, null); return Array.isArray(h) ? h : (memHist[e] || []); };
      const saveHistory = (e, l) => { memHist[e] = l; safeSet(HIST_PREFIX + e, l); };
      const hashPass = (p) => { let h = 0; for (let i = 0; i < p.length; i++) { h = ((h << 5) - h) + p.charCodeAt(i); h |= 0; } return 'h_' + Math.abs(h).toString(36) + '_' + p.length; };

      function showToast(msg, type = 'success') {
        const t = document.getElementById('toast');
        t.textContent = msg;
        t.className = 'toast fixed bottom-5 right-5 z-50 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-xl ' +
          (type === 'error' ? 'bg-rose-600' : type === 'info' ? 'bg-slate-800' : 'bg-emerald-600');
        t.classList.remove('hidden');
        requestAnimationFrame(() => t.classList.remove('opacity-0', 'translate-y-2'));
        clearTimeout(t._tm);
        t._tm = setTimeout(() => { t.classList.add('opacity-0', 'translate-y-2'); setTimeout(() => t.classList.add('hidden'), 260); }, 2500);
      }

      const applyTheme = (dark) => { document.documentElement.classList.toggle('dark', dark); safeSet(THEME_KEY, dark ? 'dark' : 'light'); };
      applyTheme(safeGet(THEME_KEY, 'light') === 'dark');
      document.getElementById('landing-theme-btn').addEventListener('click', () => applyTheme(!document.documentElement.classList.contains('dark')));
      document.getElementById('dash-theme-btn').addEventListener('click', () => applyTheme(!document.documentElement.classList.contains('dark')));

      const deployModal = document.getElementById('deploy-modal');
      ['landing-deploy-btn', 'dash-deploy-btn'].forEach((id) => document.getElementById(id).addEventListener('click', () => deployModal.classList.remove('hidden')));
      ['close-deploy-modal', 'ok-deploy-modal'].forEach((id) => document.getElementById(id).addEventListener('click', () => deployModal.classList.add('hidden')));

      // Auth View Logic
      const landingView = document.getElementById('landing-view'), authView = document.getElementById('auth-view'), dashView = document.getElementById('dashboard-view');
      const regForm = document.getElementById('register-form'), loginForm = document.getElementById('login-form');
      let authMode = 'register';
      function setAuthMode(m) {
        authMode = m;
        regForm.classList.toggle('hidden', m !== 'register');
        loginForm.classList.toggle('hidden', m !== 'login');
        document.getElementById('auth-heading').textContent = m === 'register' ? 'Sign Up' : 'Sign In';
        document.getElementById('auth-switch-text').textContent = m === 'register' ? 'Already have an account?' : "Don't have an account?";
        document.getElementById('auth-switch-btn').textContent = m === 'register' ? 'Sign In' : 'Sign Up';
      }
      function openAuth(m) { landingView.classList.add('hidden'); dashView.classList.add('hidden'); authView.classList.remove('hidden'); setAuthMode(m); }
      document.getElementById('landing-login-btn').addEventListener('click', () => openAuth('login'));
      document.getElementById('landing-signup-btn').addEventListener('click', () => openAuth('register'));
      document.getElementById('hero-start-btn').addEventListener('click', () => openAuth('register'));
      document.getElementById('auth-switch-btn').addEventListener('click', () => setAuthMode(authMode === 'register' ? 'login' : 'register'));
      document.getElementById('back-to-landing-btn').addEventListener('click', () => { authView.classList.add('hidden'); landingView.classList.remove('hidden'); });

      // Show/Hide Password
      function bindPwToggle(btnId, inpId) {
        document.getElementById(btnId).addEventListener('click', () => {
          const inp = document.getElementById(inpId), btn = document.getElementById(btnId);
          const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; btn.textContent = show ? 'Hide' : 'Show';
        });
      }
      bindPwToggle('toggle-reg-pw', 'reg-password');
      bindPwToggle('toggle-login-pw', 'login-password');

      let apiMode = false;
      let cachedHistory = [];

      async function detectBackend() {
        try {
          const r = await fetch('/api/health', { cache: 'no-store' });
          apiMode = r.ok;
        } catch {
          apiMode = false;
        }
        return apiMode;
      }

      async function doDemoLogin() {
        const email = 'demo@beamlab.edu', pw = 'demo1234';
        if (await detectBackend()) {
          try {
            let res = await fetch('/api/login', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email, password: pw })
            });
            if (!res.ok) {
              res = await fetch('/api/register', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'Demo Engineer', org: 'BeamLab Academy', email, password: pw })
              });
            }
            const d = await res.json();
            if (res.ok && d.user) { enterDashboard(d.user); showToast('Welcome to BeamLab Pro (Live DB)!', 'info'); return; }
          } catch {}
        }
        const users = getUsers();
        if (!users[email]) { users[email] = { name: 'Demo Engineer', role: 'Civil Engineering Student', org: 'BeamLab Academy', email, passHash: hashPass(pw) }; saveUsers(users); }
        enterDashboard(users[email]); showToast('Welcome to BeamLab Pro (Local Mode)!', 'info');
      }
      ['hero-demo-btn', 'demo-login-btn', 'demo-login-btn-reg'].forEach((id) => document.getElementById(id).addEventListener('click', doDemoLogin));

      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('reg-name').value.trim(), email = document.getElementById('reg-email').value.trim().toLowerCase();
        const pw = document.getElementById('reg-password').value, role = document.getElementById('reg-role').value, org = document.getElementById('reg-org').value.trim();
        const err = document.getElementById('reg-error'); err.classList.add('hidden');
        if (await detectBackend()) {
          try {
            const res = await fetch('/api/register', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name, email, password: pw, org })
            });
            const d = await res.json();
            if (!res.ok) { err.textContent = d.error || 'Registration failed.'; err.classList.remove('hidden'); return; }
            enterDashboard(d.user); showToast(`Account created! Role: ${d.user.role || 'engineer'}`); return;
          } catch {}
        }
        const users = getUsers();
        if (users[email]) { err.textContent = 'Account already exists. Switch to Sign In.'; err.classList.remove('hidden'); return; }
        users[email] = { name, email, role, org, passHash: hashPass(pw) }; saveUsers(users);
        enterDashboard(users[email]); showToast('Account created (Local Mode)!');
      });

      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('login-email').value.trim().toLowerCase(), pw = document.getElementById('login-password').value;
        const err = document.getElementById('login-error'); err.classList.add('hidden');
        if (await detectBackend()) {
          try {
            const res = await fetch('/api/login', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email, password: pw })
            });
            const d = await res.json();
            if (!res.ok) { err.textContent = d.error || 'Invalid email or password.'; err.classList.remove('hidden'); return; }
            enterDashboard(d.user); showToast('Welcome back, ' + d.user.name + '!'); return;
          } catch {}
        }
        const u = getUsers()[email];
        if (!u || u.passHash !== hashPass(pw)) { err.textContent = 'Invalid email or password.'; err.classList.remove('hidden'); return; }
        enterDashboard(u); showToast('Welcome back, ' + u.name + ' (Local Mode)!');
      });

      function enterDashboard(u) {
        currentUser = u; safeSet(SESSION_KEY, u.email);
        landingView.classList.add('hidden'); authView.classList.add('hidden'); dashView.classList.remove('hidden');
        document.getElementById('user-badge').textContent = (u.name || 'U').charAt(0).toUpperCase();
        syncHistoryFromBackend(); renderLoadInputs(); runAnalysis(); calcSlab(); calcTwoWaySlab(); calcStaircase(); calcFooting(); calcColumn(); renderBBS(); calcBrickwork(); calcFinishing(); calcExcavation(); calcSeismic(); calcAdvanced(); calcConcreteMix(); populateUnits(); switchPanel((window.INITIAL_TOOL && document.getElementById('panel-' + window.INITIAL_TOOL)) ? window.INITIAL_TOOL : 'analyzer');
      }
      document.getElementById('logout-btn').addEventListener('click', async () => {
        try { if (apiMode) await fetch('/api/logout', { method: 'POST' }); } catch {}
        currentUser = null; cachedHistory = []; try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
        dashView.classList.add('hidden'); landingView.classList.remove('hidden'); showToast('Logged out.', 'info');
      });

      const PANEL_TO_SLUG = {
        analyzer: 'beam-calculator', column: 'rcc-column-calculator', slab: 'one-way-slab-calculator',
        twowayslab: 'two-way-slab-calculator', staircase: 'staircase-calculator', footing: 'footing-calculator',
        seismic: 'seismic-wind-calculator', advanced: 'retaining-wall-load-combos', bbs: 'bbs-steel-weight-calculator',
        concrete: 'concrete-mix-calculator', brickwork: 'brick-plaster-calculator', finishing: 'paint-tiles-calculator',
        excavation: 'excavation-earthwork-calculator', converter: 'unit-converter',
        rccadv: 'rcc-design-studio', concretelab: 'concrete-lab',
        estimation: 'estimation-boq', rates: 'rates-and-specs', steel: 'steel-design-studio'
      };
      function setSlabSubtab(mode) {
        const isTwo = mode === 'two';
        document.getElementById('slab-one-wrap')?.classList.toggle('hidden', isTwo);
        document.getElementById('slab-two-wrap')?.classList.toggle('hidden', !isTwo);
        const b1 = document.getElementById('slab-tab-one'), b2 = document.getElementById('slab-tab-two');
        if (b1) b1.className = !isTwo ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-600 text-white' : 'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-800';
        if (b2) b2.className = isTwo ? 'px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-600 text-white' : 'px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-800';
      }
      document.getElementById('slab-tab-one')?.addEventListener('click', () => setSlabSubtab('one'));
      document.getElementById('slab-tab-two')?.addEventListener('click', () => setSlabSubtab('two'));

      function switchPanel(name) {
        if (name === 'twowayslab') { name = 'slab'; setSlabSubtab('two'); }
        else if (name === 'slab') { setSlabSubtab('one'); }
        document.querySelectorAll('.dash-panel').forEach((p) => p.classList.add('hidden'));
        const el = document.getElementById('panel-' + name); if (el) el.classList.remove('hidden');
        document.querySelectorAll('.sidebar-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === name));
        if (name === 'history') renderHistoryTable();
        if (name === 'profile') renderProfile();
        if (PANEL_TO_SLUG[name] && location.protocol.startsWith('http')) { try { history.replaceState(null, '', '/' + PANEL_TO_SLUG[name]); } catch {} }
      }
      document.querySelectorAll('.sidebar-btn').forEach((b) => b.addEventListener('click', () => switchPanel(b.dataset.nav)));

      // Loads UI
      const uvlCheck = document.getElementById('uvl-enable');
      uvlCheck.addEventListener('change', () => { document.getElementById('uvl-inputs').classList.toggle('hidden', !uvlCheck.checked); runAnalysis(); });
      document.getElementById('self-weight-toggle').addEventListener('change', runAnalysis);

      function renderLoadInputs() {
        const plDiv = document.getElementById('point-loads-list');
        plDiv.innerHTML = pointLoads.length === 0 ? '<div class="text-xs text-slate-400 italic">None</div>' : '';
        pointLoads.forEach((p) => {
          const r = document.createElement('div'); r.className = 'flex items-center gap-1.5';
          r.innerHTML = `<input type="number" step="1" min="0" value="${p.magnitude}" data-id="${p.id}" data-f="magnitude" class="pl-inp w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs" /><span class="text-[10px] text-slate-400">@</span><input type="number" step="0.1" min="0" value="${p.position}" data-id="${p.id}" data-f="position" class="pl-inp w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs" /><button type="button" data-rm-pl="${p.id}" class="text-rose-500 font-bold px-1">×</button>`;
          plDiv.appendChild(r);
        });
        const uDiv = document.getElementById('udls-list');
        uDiv.innerHTML = udls.length === 0 ? '<div class="text-xs text-slate-400 italic">None</div>' : '';
        udls.forEach((u) => {
          const r = document.createElement('div'); r.className = 'flex items-center gap-1';
          r.innerHTML = `<input type="number" step="0.5" min="0" value="${u.intensity}" data-id="${u.id}" data-f="intensity" class="u-inp w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs" /><input type="number" step="0.1" min="0" value="${u.start}" data-id="${u.id}" data-f="start" class="u-inp w-12 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1 py-1 text-xs" /><input type="number" step="0.1" min="0" value="${u.end}" data-id="${u.id}" data-f="end" class="u-inp w-12 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1 py-1 text-xs" /><button type="button" data-rm-u="${u.id}" class="text-rose-500 font-bold px-1">×</button>`;
          uDiv.appendChild(r);
        });
        plDiv.querySelectorAll('.pl-inp').forEach((i) => i.addEventListener('input', () => { const it = pointLoads.find((x) => x.id === i.dataset.id); if (it) it[i.dataset.f] = parseFloat(i.value) || 0; }));
        plDiv.querySelectorAll('[data-rm-pl]').forEach((b) => b.addEventListener('click', () => { pointLoads = pointLoads.filter((x) => x.id !== b.dataset.rmPl); renderLoadInputs(); runAnalysis(); }));
        uDiv.querySelectorAll('.u-inp').forEach((i) => i.addEventListener('input', () => { const it = udls.find((x) => x.id === i.dataset.id); if (it) it[i.dataset.f] = parseFloat(i.value) || 0; }));
        uDiv.querySelectorAll('[data-rm-u]').forEach((b) => b.addEventListener('click', () => { udls = udls.filter((x) => x.id !== b.dataset.rmU); renderLoadInputs(); runAnalysis(); }));
      }
      document.getElementById('add-pl-btn').addEventListener('click', () => { const s = parseFloat(document.getElementById('beam-span').value) || 6; pointLoads.push({ id: 'pl_' + Date.now() + Math.random().toString(16).slice(2,5), magnitude: 20, position: Number((s/2).toFixed(1)) }); renderLoadInputs(); runAnalysis(); });
      document.getElementById('add-udl-btn').addEventListener('click', () => { const s = parseFloat(document.getElementById('beam-span').value) || 6; udls.push({ id: 'udl_' + Date.now() + Math.random().toString(16).slice(2,5), intensity: 10, start: 0, end: s }); renderLoadInputs(); runAnalysis(); });

      // Beam Analysis Engine + Self-Weight + IS 456 Shear Stirrups
      function computeAnalysis() {
        const title = document.getElementById('project-title').value.trim() || 'Untitled Beam';
        const beamType = document.getElementById('beam-type').value;
        const span = Math.max(0.5, parseFloat(document.getElementById('beam-span').value) || 6);
        const widthMm = Math.max(100, parseFloat(document.getElementById('beam-width').value) || 300);
        const depthMm = Math.max(150, parseFloat(document.getElementById('beam-depth').value) || 500);
        const fck = Math.max(15, parseFloat(document.getElementById('beam-fck').value) || 25);
        const fy = parseFloat(document.getElementById('beam-fy').value) || 500;
        const barDia = parseFloat(document.getElementById('beam-bar-dia').value) || 16;
        const useSW = document.getElementById('self-weight-toggle').checked;
        const swKnM = useSW ? 25 * (widthMm / 1000) * (depthMm / 1000) : 0;

        const validPL = pointLoads.map((p) => ({ magnitude: Math.max(0, Number(p.magnitude) || 0), position: Math.min(span, Math.max(0, Number(p.position) || 0)) }));
        const validUDL = udls.map((u) => { const s = Math.min(span, Math.max(0, Number(u.start) || 0)); const e = Math.min(span, Math.max(s, Number(u.end) || 0)); return { intensity: Math.max(0, Number(u.intensity) || 0), start: s, end: e }; });
        let uvl = null;
        if (uvlCheck.checked) {
          const w = Math.max(0, parseFloat(document.getElementById('uvl-w').value) || 0);
          const s = Math.min(span, Math.max(0, parseFloat(document.getElementById('uvl-start').value) || 0));
          const e = Math.min(span, Math.max(s, parseFloat(document.getElementById('uvl-end').value) || span));
          if (w > 0 && e > s) uvl = { w, start: s, end: e };
        }

        const ecMpa = 5000 * Math.sqrt(fck);
        const eiKnM2 = (ecMpa * (widthMm * Math.pow(depthMm, 3) / 12)) / 1e9;
        let totalLoad = swKnM * span, momentA = swKnM * span * (span / 2);
        validPL.forEach((p) => { totalLoad += p.magnitude; momentA += p.magnitude * p.position; });
        validUDL.forEach((u) => { const l = u.end - u.start; totalLoad += u.intensity * l; momentA += u.intensity * l * ((u.start + u.end) / 2); });
        if (uvl) { const l = uvl.end - uvl.start, f = 0.5 * uvl.w * l; totalLoad += f; momentA += f * (uvl.start + (2 / 3) * l); }

        let ra = 0, rb = 0, ma = 0, mb = 0;
        if (beamType === 'ss') {
          rb = momentA / span; ra = totalLoad - rb;
        } else if (beamType === 'cantilever') {
          ra = totalLoad; ma = momentA;
        } else if (beamType === 'fixed') {
          // Fixed-Fixed analytical Fixed-End Moments (hogging +ve)
          let femA = 0, femB = 0;
          const addUdlFem = (w, a, b) => {
            if (w <= 0 || b <= a) return;
            const steps = 60, ds = (b - a) / steps;
            for (let k = 0; k < steps; k++) {
              const x = a + (k + 0.5) * ds, dP = w * ds, y = span - x;
              femA += dP * x * y * y / (span * span);
              femB += dP * x * x * y / (span * span);
            }
          };
          validPL.forEach((p) => { const a = p.position, b = span - a; femA += p.magnitude * a * b * b / (span * span); femB += p.magnitude * a * a * b / (span * span); });
          validUDL.forEach((u) => addUdlFem(u.intensity, u.start, u.end));
          if (swKnM > 0) addUdlFem(swKnM, 0, span);
          if (uvl) {
            const l = uvl.end - uvl.start, steps = 60, ds = l / steps;
            for (let k = 0; k < steps; k++) {
              const x = uvl.start + (k + 0.5) * ds, wc = uvl.w * ((x - uvl.start) / l), dP = wc * ds, y = span - x;
              femA += dP * x * y * y / (span * span);
              femB += dP * x * x * y / (span * span);
            }
          }
          ma = femA; mb = femB;
          rb = (momentA + mb - ma) / span;
          ra = totalLoad - rb;
        } else if (beamType === 'propped') {
          // Propped cantilever (fixed at A, roller at B): release B moment
          let femA = 0, femB = 0;
          const addUdlFem = (w, a, b) => {
            if (w <= 0 || b <= a) return;
            const steps = 60, ds = (b - a) / steps;
            for (let k = 0; k < steps; k++) {
              const x = a + (k + 0.5) * ds, dP = w * ds, y = span - x;
              femA += dP * x * y * y / (span * span);
              femB += dP * x * x * y / (span * span);
            }
          };
          validPL.forEach((p) => { const a = p.position, b = span - a; femA += p.magnitude * a * b * b / (span * span); femB += p.magnitude * a * a * b / (span * span); });
          validUDL.forEach((u) => addUdlFem(u.intensity, u.start, u.end));
          if (swKnM > 0) addUdlFem(swKnM, 0, span);
          ma = femA + 0.5 * femB; // carry-over factor 0.5 from released B to A
          rb = (momentA - ma) / span;
          ra = totalLoad - rb;
        }

        const n = 200, dx = span / n, xArr = [], sfArr = [], bmArr = [], defArr = [];
        for (let i = 0; i <= n; i++) {
          const x = i * dx;
          let sf = ra - swKnM * x;
          let bm = (beamType === 'ss' ? ra * x : ra * x - ma) - 0.5 * swKnM * x * x;
          validPL.forEach((p) => { if (x >= p.position) { sf -= p.magnitude; bm -= p.magnitude * (x - p.position); } });
          validUDL.forEach((u) => {
            if (x > u.start && x < u.end) { const c = x - u.start; sf -= u.intensity * c; bm -= 0.5 * u.intensity * c * c; }
            else if (x >= u.end) { const l = u.end - u.start; sf -= u.intensity * l; bm -= u.intensity * l * (x - (u.start + u.end) / 2); }
          });
          if (uvl) {
            const l = uvl.end - uvl.start;
            if (x > uvl.start && x < uvl.end) { const c = x - uvl.start, f = 0.5 * uvl.w * (c / l) * c; sf -= f; bm -= f * (c / 3); }
            else if (x >= uvl.end) { const f = 0.5 * uvl.w * l; sf -= f; bm -= f * (x - (uvl.start + (2 / 3) * l)); }
          }
          xArr.push(x); sfArr.push(sf); bmArr.push(bm);
        }

        const d2v = bmArr.map((bm) => -bm / eiKnM2);
        const slope = new Array(n + 1).fill(0), vTrial = new Array(n + 1).fill(0);
        for (let i = 1; i <= n; i++) { slope[i] = slope[i - 1] + 0.5 * (d2v[i - 1] + d2v[i]) * dx; vTrial[i] = vTrial[i - 1] + 0.5 * (slope[i - 1] + slope[i]) * dx; }
        const c1 = beamType === 'ss' ? -vTrial[n] / span : 0;
        for (let i = 0; i <= n; i++) defArr.push((vTrial[i] + c1 * xArr[i]) * 1000);

        let maxSf = sfArr[0], maxBm = bmArr[0], maxDef = defArr[0];
        for (let i = 1; i <= n; i++) {
          if (Math.abs(sfArr[i]) > Math.abs(maxSf)) maxSf = sfArr[i];
          if (Math.abs(bmArr[i]) > Math.abs(maxBm)) maxBm = bmArr[i];
          if (Math.abs(defArr[i]) > Math.abs(maxDef)) maxDef = defArr[i];
        }

        // Flexural Steel (IS 456 Cl. 38.1)
        const dEff = Math.max(100, depthMm - 40);
        const muKnM = 1.5 * Math.abs(maxBm);
        const term = 1 - (4.6 * muKnM * 1e6) / (fck * widthMm * dEff * dEff);
        let astMm2 = term > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * widthMm * dEff : ((0.5 * fck) / fy) * widthMm * dEff * 0.5;
        astMm2 = Math.max(astMm2, (0.85 * widthMm * dEff) / fy);
        const barCount = Math.max(2, Math.ceil(astMm2 / (Math.PI * barDia * barDia / 4)));

        // Shear Stirrups (IS 456 Cl. 40, approx Table 19 formula)
        const vuN = 1.5 * Math.abs(maxSf) * 1000;
        const tauV = vuN / (widthMm * dEff);
        const pt = Math.min(3.0, Math.max(0.15, (100 * astMm2) / (widthMm * dEff)));
        const beta = Math.max(1.0, (0.8 * fck) / (6.89 * pt));
        const tauC = (0.85 * Math.sqrt(0.8 * fck) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
        const asv = 2 * Math.PI * 8 * 8 / 4; // 8mm 2-legged stirrups
        const svMin = (0.87 * fy * asv) / (0.4 * widthMm);
        let sv = Math.min(0.75 * dEff, 300, svMin);
        if (tauV > tauC) {
          const vus = vuN - tauC * widthMm * dEff;
          sv = Math.min(sv, (0.87 * fy * asv * dEff) / Math.max(1, vus));
        }
        const spacingMm = Math.max(75, Math.floor(sv / 25) * 25);

        const limitMm = (span * 1000) / 250;
        const status = Math.abs(maxDef) <= limitMm ? 'PASS' : 'FAIL';

        return { title, beamType, span, widthMm, depthMm, fck, fy, barDia, swKnM, pointLoads: validPL, udls: validUDL, uvl, ra, rb, ma, maxSf, maxBm, maxDef, muKnM, astMm2, barCount, tauV, tauC, spacingMm, limitMm, status, xArr, sfArr, bmArr, defArr };
      }

      function drawLoadingSvg(r) {
        const svg = document.getElementById('loading-svg'), W = 760, pL = 70, pR = 70, bY = 115;
        const mapX = (x) => pL + (x / r.span) * (W - pL - pR);
        let h = `<defs><marker id="arR" markerWidth="8" markerHeight="8" refX="4" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#dc2626"/></marker><marker id="arA" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#d97706"/></marker></defs>`;
        r.udls.forEach((u) => {
          if (u.intensity <= 0 || u.end <= u.start) return;
          const x1 = mapX(u.start), x2 = mapX(u.end);
          h += `<rect x="${x1}" y="68" width="${x2-x1}" height="${bY-72}" fill="#f59e0b" fill-opacity="0.2"/><line x1="${x1}" y1="68" x2="${x2}" y2="68" stroke="#d97706" stroke-width="2"/>`;
          const c = Math.max(4, Math.min(18, Math.round((x2-x1)/36)));
          for (let i = 0; i <= c; i++) { const ax = x1 + (i/c)*(x2-x1); h += `<line x1="${ax}" y1="68" x2="${ax}" y2="${bY-9}" stroke="#d97706" stroke-width="1.3" marker-end="url(#arA)"/>`; }
          h += `<text x="${(x1+x2)/2}" y="58" text-anchor="middle" font-size="11" font-weight="700" fill="#b45309">UDL ${u.intensity} kN/m</text>`;
        });
        if (r.uvl) { const x1 = mapX(r.uvl.start), x2 = mapX(r.uvl.end); h += `<polygon points="${x1},${bY-4} ${x2},${bY-4} ${x2},52" fill="#14b8a6" fill-opacity="0.25" stroke="#0d9488" stroke-width="2"/><text x="${x2}" y="44" text-anchor="end" font-size="10.5" font-weight="700" fill="#0f766e">UVL 0→${r.uvl.w} kN/m</text>`; }
        r.pointLoads.forEach((p) => { if (p.magnitude <= 0) return; const px = mapX(p.position); h += `<line x1="${px}" y1="30" x2="${px}" y2="${bY-11}" stroke="#dc2626" stroke-width="2.6" marker-end="url(#arR)"/><text x="${px}" y="22" text-anchor="middle" font-size="11" font-weight="700" fill="#b91c1c">${p.magnitude} kN</text>`; });
        h += `<rect x="${pL}" y="${bY-4}" width="${W-pL-pR}" height="8" rx="2" fill="#0f172a"/>`;
        if (r.beamType === 'ss') {
          h += `<polygon points="${pL},${bY+4} ${pL-12},${bY+24} ${pL+12},${bY+24}" fill="#0f172a"/><polygon points="${W-pR},${bY+4} ${W-pR-12},${bY+24} ${W-pR+12},${bY+24}" fill="#0f172a"/>`;
          h += `<text x="${pL}" y="${bY+44}" text-anchor="middle" font-size="11" font-weight="700" fill="#0369a1">Ra=${r.ra.toFixed(1)} kN</text><text x="${W-pR}" y="${bY+44}" text-anchor="middle" font-size="11" font-weight="700" fill="#0369a1">Rb=${r.rb.toFixed(1)} kN</text>`;
        } else {
          h += `<rect x="${pL-10}" y="${bY-38}" width="10" height="76" fill="#0f172a"/><text x="${pL+8}" y="${bY+44}" font-size="11" font-weight="700" fill="#0369a1">Ra=${r.ra.toFixed(1)} kN | Ma=${r.ma.toFixed(1)} kNm</text>`;
        }
        h += `<line x1="${pL}" y1="176" x2="${W-pR}" y2="176" stroke="#64748b" stroke-dasharray="4,3"/><text x="${W/2}" y="172" text-anchor="middle" font-size="11" font-weight="600" fill="#475569">Span L = ${r.span.toFixed(2)} m</text>`;
        svg.innerHTML = h;
      }

      function renderChart(k, id, labels, data, col, bg, yLab, inv, lim) {
        if (charts[k]) charts[k].destroy();
        const ds = [{ label: yLab, data, borderColor: col, backgroundColor: bg, fill: true, borderWidth: 2.2, pointRadius: 0, tension: 0.15 }];
        if (lim !== null) ds.push({ label: `Limit L/250 (${lim.toFixed(1)} mm)`, data: labels.map(() => lim), borderColor: '#dc2626', borderWidth: 1.6, borderDash: [6, 4], pointRadius: 0, fill: false });
        charts[k] = new Chart(document.getElementById(id).getContext('2d'), {
          type: 'line', data: { labels, datasets: ds },
          options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: lim !== null, position: 'bottom' } }, scales: { x: { ticks: { maxTicksLimit: 9 } }, y: { title: { display: true, text: yLab }, reverse: inv } } }
        });
      }

      function runAnalysis() {
        const r = computeAnalysis(); lastResults = r;
        document.getElementById('beam-spec-label').textContent = `${({ss:'Simply Supported',cantilever:'Cantilever',fixed:'Fixed-Fixed',propped:'Propped Cantilever'})[r.beamType] || 'Beam'} • ${r.widthMm}×${r.depthMm} mm • M${r.fck}/Fe${r.fy}`;
        document.getElementById('kpi-ra').textContent = `${r.ra.toFixed(2)} kN`;
        document.getElementById('kpi-rb-label').textContent = r.beamType === 'ss' ? 'Reaction Rb' : 'Moment Ma';
        document.getElementById('kpi-rb-sub').textContent = r.beamType === 'ss' ? `${r.rb.toFixed(2)} kN` : `${r.ma.toFixed(2)} kNm`;
        document.getElementById('kpi-sw').textContent = `${r.swKnM.toFixed(2)} kN/m`;
        document.getElementById('kpi-sf').textContent = `${r.maxSf.toFixed(2)} kN`;
        document.getElementById('kpi-bm').textContent = `${r.maxBm.toFixed(2)} kNm`;
        document.getElementById('kpi-mu').textContent = `${r.muKnM.toFixed(2)} kNm`;
        document.getElementById('kpi-ast').textContent = `${Math.round(r.astMm2)} mm²`;
        document.getElementById('kpi-bars').textContent = `Provide ${r.barCount} – ${r.barDia}mm Ø bars (Fe${r.fy})`;
        const tauBd = (r.fck >= 30 ? 1.5 : r.fck >= 25 ? 1.4 : 1.2) * 1.6; // deformed HYSD bars
        const ldMm = Math.round((r.barDia * 0.87 * r.fy) / (4 * tauBd));
        document.getElementById('kpi-ld').textContent = `Ld (IS 456 Cl. 26.2): ${ldMm} mm`;
        document.getElementById('kpi-tauv').textContent = `${r.tauV.toFixed(2)} MPa`;
        document.getElementById('kpi-tauc').textContent = `${r.tauC.toFixed(2)} MPa`;
        document.getElementById('kpi-stirrups').textContent = `8mm 2-leg stirrups @ ${r.spacingMm} mm c/c`;
        document.getElementById('kpi-def').textContent = `${r.maxDef.toFixed(2)} mm`;
        document.getElementById('kpi-limit').textContent = `Allowable: ${r.limitMm.toFixed(2)} mm`;
        const st = document.getElementById('kpi-status');
        st.textContent = r.status === 'PASS' ? 'PASS (Safe)' : 'FAIL (Increase Depth)';
        st.className = 'inline-flex items-center px-3 py-1 rounded-full text-xs font-bold mt-1 ' + (r.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800');
        drawLoadingSvg(r);
        const labels = r.xArr.map((x) => x.toFixed(2));
        renderChart('sfd', 'sfd-chart', labels, r.sfArr, '#0284c7', 'rgba(2,132,199,0.16)', 'SF (kN)', false, null);
        renderChart('bmd', 'bmd-chart', labels, r.bmArr, '#16a34a', 'rgba(22,163,74,0.16)', 'BM (kNm)', false, null);
        renderChart('def', 'def-chart', labels, r.defArr, '#7c3aed', 'rgba(124,58,237,0.16)', 'Deflection (mm)', true, r.limitMm);
      }

      document.getElementById('analyze-btn').addEventListener('click', () => { runAnalysis(); showToast('Solved!'); });
      document.getElementById('print-btn').addEventListener('click', () => window.print());
      document.getElementById('save-btn').addEventListener('click', async () => {
        if (!currentUser || !lastResults) return;
        if (apiMode) {
          try {
            const payload = {
              title: document.getElementById('project-title').value.trim() || 'Untitled Beam',
              beamType: document.getElementById('beam-type').value,
              span: parseFloat(document.getElementById('beam-span').value) || 6,
              widthMm: parseFloat(document.getElementById('beam-width').value) || 300,
              depthMm: parseFloat(document.getElementById('beam-depth').value) || 500,
              fck: parseFloat(document.getElementById('beam-fck').value) || 25,
              fy: parseFloat(document.getElementById('beam-fy').value) || 500,
              barDia: parseFloat(document.getElementById('beam-bar-dia').value) || 16,
              pointLoads: pointLoads.map((p) => ({ magnitude: p.magnitude, position: p.position })),
              udls: udls.map((u) => ({ intensity: u.intensity, start: u.start, end: u.end })),
              uvl: (typeof uvl !== 'undefined' && uvl && uvl.w > 0) ? uvl : null
            };
            const res = await fetch('/api/history', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const d = await res.json();
            if (!res.ok) { showToast(d.error || 'Could not save to server.', 'error'); return; }
            await syncHistoryFromBackend();
            showToast('Saved to Database!');
            return;
          } catch {}
        }
        const l = getHistory(currentUser.email);
        l.unshift({ id: 'an_' + Date.now(), savedAt: new Date().toLocaleString(), isShared: false, ...lastResults, xArr: undefined, sfArr: undefined, bmArr: undefined, defArr: undefined });
        saveHistory(currentUser.email, l); updateHistoryCount(); showToast('Saved to History (Local)!');
      });
      document.getElementById('export-csv-btn').addEventListener('click', () => {
        if (!lastResults) return;
        const rows = [['Position_m','SF_kN','BM_kNm','Deflection_mm']];
        for (let i = 0; i < lastResults.xArr.length; i++) rows.push([lastResults.xArr[i].toFixed(4), lastResults.sfArr[i].toFixed(4), lastResults.bmArr[i].toFixed(4), lastResults.defArr[i].toFixed(4)]);
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((x) => x.join(',')).join('\n')], { type: 'text/csv' })); a.download = 'beamlab_results.csv'; document.body.appendChild(a); a.click(); a.remove(); showToast('CSV downloaded!');
      });

      // One-Way Slab Calculator
      function calcSlab() {
        const Lx = Math.max(1, parseFloat(document.getElementById('sl-span').value) || 3.5);
        const ll = Math.max(0.5, parseFloat(document.getElementById('sl-ll').value) || 3.0);
        const ff = Math.max(0, parseFloat(document.getElementById('sl-ff').value) || 1.0);
        const fck = parseFloat(document.getElementById('sl-fck').value) || 25;
        const fy = parseFloat(document.getElementById('sl-fy').value) || 500;
        const sup = document.getElementById('sl-support').value || 'ss';
        const cover = Math.max(15, parseFloat(document.getElementById('sl-cover').value) || 20);
        const barDia = 10;

        const basicLD = sup === 'cant' ? 7 : sup === 'cont' ? 26 : 20;
        const mfEst = fy <= 415 ? 1.4 : fy <= 500 ? 1.25 : 1.15;
        const dEff = Math.max(100, Math.ceil(((Lx * 1000) / (basicLD * mfEst)) / 5) * 5);
        const D = dEff + cover + barDia / 2;

        const wu = 1.5 * ((D / 1000) * 25 + ff + ll);
        const mu = sup === 'cant' ? (wu * Lx * Lx) / 2 : sup === 'cont' ? (wu * Lx * Lx) / 10 : (wu * Lx * Lx) / 8;
        const vu = sup === 'cant' ? wu * Lx : (wu * Lx) / 2;

        const astMin = (fy >= 415 ? 0.0012 : 0.0015) * 1000 * D;
        const term = 1 - (4.6 * mu * 1e6) / (fck * 1000 * dEff * dEff);
        const astCalc = term > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * 1000 * dEff : astMin * 2.5;
        const astReq = Math.max(astMin, astCalc);

        const areaBar10 = Math.PI * barDia * barDia / 4;
        const maxSpMain = Math.min(300, Math.floor((3 * dEff) / 10) * 10);
        const spMain = Math.min(maxSpMain, Math.max(75, Math.floor((1000 * areaBar10) / astReq / 10) * 10));
        const astProv = (1000 * areaBar10) / spMain;

        const spDist = Math.min(300, Math.max(100, Math.floor((1000 * (Math.PI * 8 * 8 / 4)) / astMin / 10) * 10));

        // Shear Check (IS 456 Cl. 40 + Table 19 approx + Cl. 40.2.1.1 slab k factor)
        const pt = (100 * astProv) / (1000 * dEff);
        const beta = Math.max(1, (0.8 * fck) / (6.89 * Math.max(0.15, pt)));
        const tauC = (0.85 * Math.sqrt(0.8 * fck) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
        const kSlab = D <= 150 ? 1.3 : D >= 300 ? 1.0 : 1.3 - ((D - 150) / 150) * 0.3;
        const tauCAllow = kSlab * tauC;
        const tauV = (vu * 1000) / (1000 * dEff);
        const shearPass = tauV <= tauCAllow;

        // Deflection Check (IS 456 Cl. 23.2.1 modification factor Mf)
        const fs = 0.58 * fy * (astReq / astProv);
        const denom = 0.225 + 0.00322 * fs - 0.625 * Math.log10(Math.max(0.1, pt));
        const mf = Math.max(0.8, Math.min(2.0, 1 / Math.max(0.25, denom)));
        const actualLD = (Lx * 1000) / dEff;
        const allowLD = basicLD * mf;
        const defPass = actualLD <= allowLD;

        document.getElementById('sl-d').textContent = `${Math.round(D)} / ${dEff} mm`;
        document.getElementById('sl-wu').textContent = `${wu.toFixed(1)} kN/m²`;
        document.getElementById('sl-main').textContent = `10mm @ ${spMain} c/c`;
        document.getElementById('sl-dist').textContent = `8mm @ ${spDist} c/c`;
        document.getElementById('sl-mu').textContent = `${mu.toFixed(2)} kNm/m`;
        document.getElementById('sl-deff').textContent = `${dEff} mm`;
        document.getElementById('sl-ast-req').textContent = `${Math.round(astReq)} mm²/m`;
        document.getElementById('sl-ast-prov').textContent = `${Math.round(astProv)} mm²/m`;

        document.getElementById('sl-shear-detail').textContent = `τv = ${tauV.toFixed(3)} vs k·τc = ${tauCAllow.toFixed(3)} MPa (k=${kSlab.toFixed(2)})`;
        const shEl = document.getElementById('sl-shear-status');
        shEl.textContent = shearPass ? 'PASS' : 'FAIL';
        shEl.className = `px-3 py-1 rounded-full text-xs font-bold ${shearPass ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`;

        document.getElementById('sl-def-detail').textContent = `l/d = ${actualLD.toFixed(1)} vs Allow = ${allowLD.toFixed(1)} (Mf=${mf.toFixed(2)})`;
        const dfEl = document.getElementById('sl-def-status');
        dfEl.textContent = defPass ? 'PASS' : 'FAIL';
        dfEl.className = `px-3 py-1 rounded-full text-xs font-bold ${defPass ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`;
      }
      ['sl-span', 'sl-ll', 'sl-ff', 'sl-fck', 'sl-fy', 'sl-support', 'sl-cover'].forEach((id) => document.getElementById(id).addEventListener('input', calcSlab));

            // Footing, Concrete Mix, Unit Converter
      function calcFooting() {
        const P = Math.max(10, parseFloat(document.getElementById('ft-load').value) || 800);
        const sbc = Math.max(20, parseFloat(document.getElementById('ft-sbc').value) || 180);
        const D = Math.max(200, parseFloat(document.getElementById('ft-depth').value) || 450);
        const col = Math.max(200, parseFloat(document.getElementById('ft-col')?.value) || 350);
        const pct = Math.max(0, parseFloat(document.getElementById('ft-self').value) || 10);
        const fck = parseFloat(document.getElementById('ft-fck')?.value) || 25;
        const fy = parseFloat(document.getElementById('ft-fy')?.value) || 500;
        const tot = P * (1 + pct / 100);
        const area = tot / sbc;
        const B = Math.ceil(Math.sqrt(area) * 10) / 10;
        const qAct = tot / (B * B);
        const qU = (1.5 * P) / (B * B);
        // Auto-increment D (+50 mm steps) until both one-way & punching shear pass (cap 1500 mm)
        let Duse = D;
        let autoBumped = false;
        while (Duse < 1500) {
          const de = Duse - 56;
          const pr = Math.max(0.05, (B - col / 1000) / 2);
          const arm1t = Math.max(0, pr - de / 1000);
          const tv1t = (qU * B * arm1t * 1000) / (B * 1000 * de);
          const mut = qU * B * (pr * pr) / 2;
          const tmt = 1 - (4.6 * mut * 1e6) / (fck * B * 1000 * de * de);
          const astt = tmt > 0 ? Math.max(0.0012 * B * 1000 * Duse, ((0.5 * fck) / fy) * (1 - Math.sqrt(tmt)) * B * 1000 * de) : 0.0012 * B * 1000 * Duse;
          const ptt = Math.min(3.0, Math.max(0.15, (100 * astt) / (B * 1000 * de)));
          const betat = (0.8 * fck) / (6.89 * ptt);
          const tct = 0.85 * Math.sqrt(0.8 * fck) * ((Math.sqrt(1 + 5 * betat) - 1) / (6 * betat));
          const bot = (col + de) / 1000;
          const tpt = (Math.max(0, qU * (B * B - bot * bot)) * 1000) / (4 * (col + de) * de);
          if (tv1t <= tct && tpt <= 0.25 * Math.sqrt(fck)) break;
          Duse += 50;
          autoBumped = true;
        }
        const dEff = Duse - 56;
        const proj = Math.max(0.05, (B - col / 1000) / 2);
        const Mu = qU * B * (proj * proj) / 2;
        const xuMaxD = 700 / (1100 + 0.87 * fy);
        const MuLim = 0.36 * xuMaxD * (1 - 0.42 * xuMaxD) * fck * (B * 1000) * dEff * dEff / 1e6;
        const term = 1 - (4.6 * Mu * 1e6) / (fck * B * 1000 * dEff * dEff);
        const astMin = 0.0012 * B * 1000 * D;
        const astReq = term > 0 ? Math.max(astMin, ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * B * 1000 * dEff) : astMin;
        const sp12 = Math.min(300, Math.max(75, Math.floor((B * 1000 * 113.1) / astReq / 10) * 10));
        // One-way shear at d from column face
        const arm1 = Math.max(0, proj - dEff / 1000);
        const Vu1 = qU * B * arm1;
        const tauV1 = (Vu1 * 1000) / (B * 1000 * dEff);
        const pt = Math.min(3.0, Math.max(0.15, (100 * astReq) / (B * 1000 * dEff)));
        const beta = (0.8 * fck) / (6.89 * pt);
        const tauC = 0.85 * Math.sqrt(0.8 * fck) * ((Math.sqrt(1 + 5 * beta) - 1) / (6 * beta));
        // Two-way punching shear at d/2 from column face
        const boSide = (col + dEff) / 1000;
        const VuPunch = Math.max(0, qU * (B * B - boSide * boSide));
        const tauPunch = (VuPunch * 1000) / (4 * (col + dEff) * dEff);
        const tauPunchAllow = 0.25 * Math.sqrt(fck);

        document.getElementById('ft-total-load').textContent = `${tot.toFixed(1)} kN`;
        document.getElementById('ft-req-area').textContent = `${area.toFixed(2)} m²`;
        document.getElementById('ft-side').textContent = `${B.toFixed(1)}×${B.toFixed(1)} m`;
        const tbdFt = ({ 20: 1.2, 25: 1.4, 30: 1.5 }[fck] || 1.4) * 1.6;
        const ldFt = (12 * 0.87 * fy) / (4 * tbdFt);
        const availEmb = Math.max(0, proj * 1000 - 50);
        document.getElementById('ft-vol').textContent = `D=${Duse}mm${autoBumped ? ' (auto ↑)' : ''} • Vol ${(B * B * Duse / 1000).toFixed(2)} m³ • Ld=${Math.ceil(ldFt)}≤${Math.round(availEmb)}`;
        document.getElementById('ft-qact').textContent = `${qAct.toFixed(1)} kN/m²`;
        const qOk = qAct <= sbc;
        const qcEl = document.getElementById('ft-qcheck');
        qcEl.textContent = qOk ? `PASS (≤ ${sbc} kN/m²)` : `FAIL (> ${sbc} kN/m²)`;
        qcEl.className = `text-[11px] font-bold ${qOk ? 'text-emerald-600' : 'text-rose-600'}`;
        document.getElementById('ft-mu').textContent = `Mu = ${Mu.toFixed(1)} kNm${Mu > MuLim ? ' (Inc. D!)' : ''}`;
        document.getElementById('ft-steel').textContent = `12mm @ ${sp12} c/c (Ast req: ${Math.round(astReq)} mm²)`;
        const s1Ok = tauV1 <= tauC;
        const ow = document.getElementById('ft-oneway');
        ow.textContent = s1Ok ? 'PASS' : 'FAIL (Inc. D)';
        ow.className = `text-base font-extrabold mt-1 ${s1Ok ? 'text-emerald-600' : 'text-rose-600'}`;
        document.getElementById('ft-oneway-sub').textContent = `τv = ${tauV1.toFixed(2)} vs τc = ${tauC.toFixed(2)} MPa`;
        const spOk = tauPunch <= tauPunchAllow;
        const pw = document.getElementById('ft-punch');
        pw.textContent = spOk ? 'PASS' : 'FAIL (Inc. D)';
        pw.className = `text-base font-extrabold mt-1 ${spOk ? 'text-emerald-600' : 'text-rose-600'}`;
        document.getElementById('ft-punch-sub').textContent = `τp = ${tauPunch.toFixed(2)} vs ${tauPunchAllow.toFixed(2)} MPa`;
      }
      ['ft-load','ft-sbc','ft-depth','ft-col','ft-self','ft-fck','ft-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcFooting));

      const RATIOS = { M15:[1,2,4], M20:[1,1.5,3], M25:[1,1,2] };
      function calcConcreteMix() {
        const [c,s,a] = RATIOS[document.getElementById('mix-grade').value] || [1,1.5,3];
        const vol = parseFloat(document.getElementById('mix-vol').value) || 1, wc = parseFloat(document.getElementById('mix-wc').value) || 0.5, rate = parseFloat(document.getElementById('mix-bag-rate').value) || 390;
        const dry = vol * 1.54, sum = c + s + a, bags = Math.ceil(((c/sum)*dry)/0.0347), sand = (s/sum)*dry, agg = (a/sum)*dry;
        document.getElementById('mix-cement-bags').textContent = `${bags} bags`;
        document.getElementById('mix-cement-kg').textContent = `${(bags*50).toLocaleString()} kg`;
        document.getElementById('mix-sand-m3').textContent = `${sand.toFixed(2)} m³`;
        document.getElementById('mix-sand-cft').textContent = `${(sand*35.315).toFixed(1)} CFT`;
        document.getElementById('mix-agg-m3').textContent = `${agg.toFixed(2)} m³`;
        document.getElementById('mix-agg-cft').textContent = `${(agg*35.315).toFixed(1)} CFT`;
        document.getElementById('mix-water').textContent = `${Math.round(bags*50*wc).toLocaleString()} L`;
        document.getElementById('mix-cost').textContent = `Est: ₹${Math.round(bags*rate).toLocaleString()}`;
      }
      ['mix-grade','mix-vol','mix-wc','mix-bag-rate'].forEach((id) => document.getElementById(id).addEventListener('input', calcConcreteMix));

      const UNITS = { length:{m:1,cm:0.01,mm:0.001,ft:0.3048,in:0.0254,km:1000}, area:{'m²':1,'ft²':0.092903,acre:4046.856,hectare:10000,bigha:1337.8}, pressure:{MPa:1e6,kPa:1e3,psi:6894.76,'kg/cm²':98066.5,bar:1e5}, force:{kN:1000,N:1,tonf:9806.65,kip:4448.22} };
      function populateUnits() {
        const cat = document.getElementById('conv-cat').value, sel = document.getElementById('conv-from'); sel.innerHTML = '';
        Object.keys(UNITS[cat]).forEach((u) => { const o = document.createElement('option'); o.value = u; o.textContent = u; sel.appendChild(o); });
        runConverter();
      }
      function runConverter() {
        const cat = document.getElementById('conv-cat').value, base = (parseFloat(document.getElementById('conv-val').value) || 0) * UNITS[cat][document.getElementById('conv-from').value];
        const out = document.getElementById('conv-results'); out.innerHTML = '';
        Object.entries(UNITS[cat]).forEach(([u,f]) => { const d = document.createElement('div'); d.className = 'rounded-xl bg-slate-100 dark:bg-slate-800 p-3'; d.innerHTML = `<div class="text-[11px] font-semibold text-slate-500 uppercase">${u}</div><div class="text-base font-extrabold font-mono">${(base/f).toLocaleString(undefined,{maximumFractionDigits:4})}</div>`; out.appendChild(d); });
      }
      document.getElementById('conv-cat').addEventListener('change', populateUnits);
      document.getElementById('conv-val').addEventListener('input', runConverter);
      document.getElementById('conv-from').addEventListener('change', runConverter);

      // History & Profile (Real Flask API + Local fallback)
      async function syncHistoryFromBackend() {
        if (!currentUser) return;
        if (apiMode) {
          try {
            const res = await fetch('/api/history');
            if (res.ok) {
              const d = await res.json();
              cachedHistory = d.items || [];
              document.getElementById('history-count').textContent = cachedHistory.length;
              return;
            }
          } catch {}
        }
        cachedHistory = getHistory(currentUser.email);
        document.getElementById('history-count').textContent = cachedHistory.length;
      }
      function updateHistoryCount() {
        if (!currentUser) return;
        document.getElementById('history-count').textContent = apiMode ? cachedHistory.length : getHistory(currentUser.email).length;
      }
      async function renderHistoryTable() {
        if (!currentUser) return;
        await syncHistoryFromBackend();
        const q = document.getElementById('history-search').value.trim().toLowerCase(), flt = document.getElementById('history-filter').value;
        const list = cachedHistory.filter((i) => (!q || (i.title || '').toLowerCase().includes(q)) && (flt === 'all' || i.status === flt));
        const tbody = document.getElementById('history-tbody'); tbody.innerHTML = '';
        document.getElementById('history-empty').classList.toggle('hidden', list.length > 0);
        document.getElementById('history-table').classList.toggle('hidden', list.length === 0);
        list.forEach((i) => {
          const tr = document.createElement('tr'); tr.className = 'hover:bg-slate-50 dark:hover:bg-slate-800/50';
          const bLabel = i.beamType === 'ss' ? 'SS' : i.beamType === 'fixed' ? 'Fixed' : i.beamType === 'propped' ? 'Propped' : 'Cantilever';
          const shareBtn = apiMode ? `<button type="button" data-sh="${i.id}" data-shared="${i.isShared ? '1' : '0'}" class="text-xs font-semibold ${i.isShared ? 'text-emerald-600' : 'text-slate-500'} hover:underline">${i.isShared ? 'Shared ✓' : 'Share'}</button>` : '';
          tr.innerHTML = `<td class="py-2.5 px-2"><div class="font-semibold">${i.title}</div><div class="text-[11px] text-slate-400">${i.savedAt}</div></td><td class="py-2.5 px-2 text-xs text-slate-500">${bLabel} • ${i.span}m • ${i.widthMm}×${i.depthMm}</td><td class="py-2.5 px-2 text-right font-mono text-xs">${Number(i.maxSf).toFixed(1)} kN</td><td class="py-2.5 px-2 text-right font-mono text-xs">${Number(i.maxBm).toFixed(1)} kNm</td><td class="py-2.5 px-2 text-center"><span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${i.status==='PASS'?'bg-emerald-100 text-emerald-800':'bg-rose-100 text-rose-800'}">${i.status}</span></td><td class="py-2.5 px-2 text-right whitespace-nowrap space-x-2">${shareBtn}<button type="button" data-ld="${i.id}" class="text-xs font-semibold text-sky-600 hover:underline">Load</button><button type="button" data-dl="${i.id}" class="text-xs font-semibold text-rose-600 hover:underline">Delete</button></td>`;
          tbody.appendChild(tr);
        });
        tbody.querySelectorAll('[data-ld]').forEach((b) => b.addEventListener('click', () => {
          const f = cachedHistory.find((x) => String(x.id) === String(b.dataset.ld)); if (!f) return;
          document.getElementById('project-title').value = f.title; document.getElementById('beam-type').value = f.beamType;
          document.getElementById('beam-span').value = f.span; document.getElementById('beam-width').value = f.widthMm; document.getElementById('beam-depth').value = f.depthMm;
          pointLoads = (f.pointLoads || []).map((p,idx) => ({ id:'pl_'+idx+Date.now(), magnitude:p.magnitude, position:p.position }));
          udls = (f.udls || []).map((u,idx) => ({ id:'u_'+idx+Date.now(), intensity:u.intensity, start:u.start, end:u.end }));
          renderLoadInputs(); runAnalysis(); switchPanel('analyzer'); showToast('Loaded!');
        }));
        tbody.querySelectorAll('[data-sh]').forEach((b) => b.addEventListener('click', async () => {
          const next = b.dataset.shared !== '1';
          const res = await fetch(`/api/history/${b.dataset.sh}/share`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isShared: next })
          });
          if (!res.ok) { showToast('Could not update share status.', 'error'); return; }
          showToast(next ? 'Shared with Team!' : 'Made Private.', 'info');
          renderHistoryTable();
        }));
        tbody.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', async () => {
          if (apiMode) {
            const res = await fetch(`/api/history/${b.dataset.dl}`, { method: 'DELETE' });
            if (!res.ok) { showToast('Delete failed (check role permissions).', 'error'); return; }
          } else {
            saveHistory(currentUser.email, getHistory(currentUser.email).filter((x) => String(x.id) !== String(b.dataset.dl)));
          }
          await syncHistoryFromBackend(); renderHistoryTable(); showToast('Deleted.', 'info');
        }));
      }
      document.getElementById('history-search').addEventListener('input', renderHistoryTable);
      document.getElementById('history-filter').addEventListener('change', renderHistoryTable);
      document.getElementById('export-json-btn').addEventListener('click', () => {
        if (!currentUser) return;
        const data = apiMode ? cachedHistory : getHistory(currentUser.email);
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type:'application/json' })); a.download = 'beamlab_history.json'; document.body.appendChild(a); a.click(); a.remove();
      });

      async function renderProfile() {
        if (!currentUser) return;
        let h = cachedHistory;
        if (apiMode) {
          try {
            const mr = await fetch('/api/me');
            if (mr.ok) {
              const md = await mr.json();
              currentUser = { ...currentUser, ...md.user };
              document.getElementById('stat-total').textContent = md.stats.total;
              document.getElementById('stat-pass').textContent = md.stats.passed;
              document.getElementById('stat-fail').textContent = md.stats.failed;
              document.getElementById('prof-name').value = currentUser.name || '';
              document.getElementById('prof-role').value = currentUser.role || '';
              document.getElementById('prof-org').value = currentUser.org || '';
              document.getElementById('prof-email').value = currentUser.email || '';
              return;
            }
          } catch {}
        }
        h = getHistory(currentUser.email);
        document.getElementById('stat-total').textContent = h.length;
        document.getElementById('stat-pass').textContent = h.filter((x) => x.status === 'PASS').length;
        document.getElementById('stat-fail').textContent = h.filter((x) => x.status === 'FAIL').length;
        document.getElementById('prof-name').value = currentUser.name || '';
        document.getElementById('prof-role').value = currentUser.role || '';
        document.getElementById('prof-org').value = currentUser.org || '';
        document.getElementById('prof-email').value = currentUser.email || '';
      }
      document.getElementById('profile-form').addEventListener('submit', async (e) => {
        e.preventDefault(); if (!currentUser) return;
        const name = document.getElementById('prof-name').value.trim(), org = document.getElementById('prof-org').value.trim();
        if (apiMode) {
          const res = await fetch('/api/profile', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, org })
          });
          if (!res.ok) { showToast('Could not update profile.', 'error'); return; }
          const d = await res.json();
          currentUser = { ...currentUser, ...d.user };
          document.getElementById('user-badge').textContent = currentUser.name.charAt(0).toUpperCase();
          showToast('Profile saved to Database!'); return;
        }
        currentUser.name = name; currentUser.role = document.getElementById('prof-role').value.trim(); currentUser.org = org;
        const us = getUsers(); us[currentUser.email] = currentUser; saveUsers(us);
        document.getElementById('user-badge').textContent = currentUser.name.charAt(0).toUpperCase(); showToast('Profile updated!');
      });

            // RCC Short Column Design (IS 456:2000 Cl. 39.3)
      function calcColumn() {
        const Pu = Math.max(50, parseFloat(document.getElementById('col-pu').value) || 1200) * 1000;
        const b = Math.max(200, parseFloat(document.getElementById('col-b').value) || 300);
        const D = Math.max(200, parseFloat(document.getElementById('col-d').value) || 400);
        const fck = parseFloat(document.getElementById('col-fck').value) || 25;
        const fy = parseFloat(document.getElementById('col-fy').value) || 500;
        const dia = parseFloat(document.getElementById('col-dia').value) || 16;
        const shape = document.getElementById('col-shape')?.value || 'rect';
        const colLen = Math.max(1000, parseFloat(document.getElementById('col-len')?.value) || 3000);
        const Ag = shape === 'circ' ? (Math.PI * b * b) / 4 : b * D;
        const leastDim = shape === 'circ' ? b : Math.min(b, D);
        const slend = colLen / leastDim;
        const eMin = Math.max(colLen / 500 + leastDim / 30, 20);
        const slOut = document.getElementById('col-slender-out');
        if (slOut) {
          const isShort = slend < 12;
          slOut.textContent = `le/D=${slend.toFixed(1)} (${isShort ? 'Short OK' : 'Slender!'}) • emin=${eMin.toFixed(1)}mm`;
          slOut.className = `font-bold mt-0.5 ${isShort ? 'text-emerald-600' : 'text-amber-600'}`;
        }
        const minAsc = 0.008 * Ag, maxAsc = 0.06 * Ag;
        // Pu = 0.4*fck*(Ag - Asc) + 0.67*fy*Asc
        const reqAsc = Math.max(minAsc, (Pu - 0.4 * fck * Ag) / (0.67 * fy - 0.4 * fck));
        const pct = (reqAsc / Ag) * 100;
        const bars = Math.max(4, Math.ceil(reqAsc / (Math.PI * dia * dia / 4)));
        const tieDia = Math.max(6, Math.ceil(dia / 4));
        const tieSp = Math.min(b, D, 16 * dia, 300);
        document.getElementById('col-asc').textContent = `${Math.round(reqAsc)} mm²`;
        document.getElementById('col-pct').textContent = `${pct.toFixed(2)}% of Ag (${(Ag/1e3).toFixed(0)}k mm²)`;
        document.getElementById('col-bars').textContent = `${bars} – ${dia}mm Ø`;
        document.getElementById('col-ties').textContent = `${tieDia}mm @ ${Math.floor(tieSp / 25) * 25} mm c/c`;
        const st = document.getElementById('col-status');
        if (reqAsc <= maxAsc) {
          st.textContent = pct <= 4.0 ? 'SAFE (OK)' : 'SAFE (Heavy Steel)';
          st.className = 'inline-flex items-center px-3 py-1 rounded-full text-xs font-bold mt-2 bg-emerald-100 text-emerald-800';
        } else {
          st.textContent = 'FAIL (>6% Steel)';
          st.className = 'inline-flex items-center px-3 py-1 rounded-full text-xs font-bold mt-2 bg-rose-100 text-rose-800';
        }
      }
      ['col-pu','col-b','col-d','col-fck','col-fy','col-dia'].forEach((id) => document.getElementById(id).addEventListener('input', calcColumn));

      // BBS / Steel Weight Calculator
      let bbsRows = [
        { id: 'b1', mark: 'Beam Main Bar', dia: 16, len: 6.4, nos: 4 },
        { id: 'b2', mark: 'Beam Stirrups', dia: 8, len: 1.5, nos: 30 },
        { id: 'b3', mark: 'Slab Main Bar', dia: 10, len: 3.8, nos: 22 }
      ];
      function calcBBSTotals() {
        const rate = Math.max(0, parseFloat(document.getElementById('bbs-rate').value) || 0);
        const allowPct = Math.max(0, parseFloat(document.getElementById('bbs-allow')?.value) || 0);
        const factor = 1 + allowPct / 100;
        let rawKg = 0;
        const byDia = {};
        bbsRows.forEach((r) => {
          const wt = ((r.dia * r.dia * r.len) / 162) * r.nos;
          rawKg += wt;
          byDia[r.dia] = (byDia[r.dia] || 0) + wt * factor;
          const cell = document.getElementById('bbs-wt-' + r.id);
          if (cell) cell.textContent = wt.toFixed(2);
        });
        const totalKg = rawKg * factor;
        document.getElementById('bbs-total-kg').textContent = `${totalKg.toFixed(1)} kg`;
        const rk = document.getElementById('bbs-raw-kg');
        if (rk) rk.textContent = `Net: ${rawKg.toFixed(1)} kg + ${allowPct}% allowance`;
        document.getElementById('bbs-total-ton').textContent = `${(totalKg / 1000).toFixed(3)} MT`;
        document.getElementById('bbs-total-cost').textContent = `₹${Math.round(totalKg * rate).toLocaleString()}`;
        const ds = document.getElementById('bbs-dia-summary');
        if (ds) {
          const dias = Object.keys(byDia).map(Number).sort((a, b) => a - b);
          ds.innerHTML = dias.length
            ? dias.map((d) => `<span class="px-2.5 py-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold">${d}mm: <span class="text-sky-600 font-mono">${byDia[d].toFixed(1)} kg</span></span>`).join('')
            : '<span class="text-slate-400">No bars added.</span>';
        }
      }
      function renderBBS() {
        const tb = document.getElementById('bbs-tbody'); tb.innerHTML = '';
        bbsRows.forEach((r) => {
          const tr = document.createElement('tr');
          tr.innerHTML = `
            <td class="py-2 px-2"><input type="text" value="${r.mark}" data-id="${r.id}" data-f="mark" class="bbs-inp w-36 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" /></td>
            <td class="py-2 px-2"><select data-id="${r.id}" data-f="dia" class="bbs-inp rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs">${[8,10,12,16,20,25,32].map(d => `<option value="${d}" ${r.dia==d?'selected':''}>${d} mm</option>`).join('')}</select></td>
            <td class="py-2 px-2"><input type="number" step="0.1" min="0" value="${r.len}" data-id="${r.id}" data-f="len" class="bbs-inp w-20 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" /></td>
            <td class="py-2 px-2"><input type="number" step="1" min="1" value="${r.nos}" data-id="${r.id}" data-f="nos" class="bbs-inp w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs" /></td>
            <td id="bbs-wt-${r.id}" class="py-2 px-2 text-right font-mono font-bold">—</td>
            <td class="py-2 px-2 text-right"><button type="button" data-bbs-del="${r.id}" class="text-rose-500 font-bold px-1">×</button></td>`;
          tb.appendChild(tr);
        });
        tb.querySelectorAll('.bbs-inp').forEach((inp) => inp.addEventListener('input', () => {
          const item = bbsRows.find((x) => x.id === inp.dataset.id); if (!item) return;
          item[inp.dataset.f] = inp.dataset.f === 'mark' ? inp.value : (parseFloat(inp.value) || 0);
          calcBBSTotals();
        }));
        tb.querySelectorAll('[data-bbs-del]').forEach((b) => b.addEventListener('click', () => {
          bbsRows = bbsRows.filter((x) => x.id !== b.dataset.bbsDel); renderBBS();
        }));
        calcBBSTotals();
      }
      document.getElementById('bbs-add-btn').addEventListener('click', () => {
        bbsRows.push({ id: 'b_' + Date.now(), mark: 'New Bar', dia: 12, len: 4.0, nos: 10 });
        renderBBS();
      });
      document.getElementById('bbs-rate').addEventListener('input', calcBBSTotals);
      document.getElementById('bbs-allow')?.addEventListener('input', calcBBSTotals);

      // Brickwork & Plaster Estimator
      function calcBrickwork() {
        const L = Math.max(0.5, parseFloat(document.getElementById('bw-len').value) || 10);
        const H = Math.max(0.5, parseFloat(document.getElementById('bw-ht').value) || 3);
        const ded = Math.max(0, parseFloat(document.getElementById('bw-ded').value) || 0);
        const thk = parseFloat(document.getElementById('bw-thk').value) || 0.23;
        const ratio = parseFloat(document.getElementById('bw-ratio').value) || 6;
        const plMm = parseFloat(document.getElementById('bw-plaster').value) || 12;

        const netArea = Math.max(0, L * H - ded);
        const wallVol = netArea * thk;
        const bricks = Math.ceil(wallVol * 500 * 1.05); // 5% wastage
        const wetMortar = Math.max(0, wallVol - bricks * 0.19 * 0.09 * 0.09);
        const dryMortar = wetMortar * 1.33;
        const bwCemBags = (dryMortar / (1 + ratio)) / 0.0347;
        const bwSandM3 = (dryMortar * ratio) / (1 + ratio);

        const plWetVol = netArea * 2 * (plMm / 1000); // both sides
        const plDryVol = plWetVol * 1.33;
        const plCemBags = (plDryVol / 5) / 0.0347; // standard 1:4 plaster
        const plSandM3 = (plDryVol * 4) / 5;

        document.getElementById('bw-bricks').textContent = `${bricks.toLocaleString()} nos`;
        document.getElementById('bw-vol').textContent = `Vol: ${wallVol.toFixed(2)} m³ (5% wastage)`;
        document.getElementById('bw-cem-bags').textContent = `${Math.ceil(bwCemBags)} bags`;
        document.getElementById('bw-sand-cft').textContent = `Sand: ${(bwSandM3 * 35.315).toFixed(1)} CFT`;
        document.getElementById('bw-pl-cem').textContent = `${Math.ceil(plCemBags)} bags`;
        document.getElementById('bw-pl-sand').textContent = `Sand: ${(plSandM3 * 35.315).toFixed(1)} CFT`;
        document.getElementById('bw-tot-cem').textContent = `${Math.ceil(bwCemBags + plCemBags)} bags`;
      }
      ['bw-len','bw-ht','bw-ded','bw-thk','bw-ratio','bw-plaster'].forEach((id) => document.getElementById(id).addEventListener('input', calcBrickwork));

      
      // Two-Way Slab Design (IS 456:2000 Table 26 exact negative & positive coefficients)
      const TW_COEFF = {
        interior:  { axNeg: [0.032,0.037,0.043,0.047,0.051,0.053,0.056], axPos: [0.024,0.028,0.032,0.036,0.039,0.041,0.045], ayNeg: 0.032, ayPos: 0.024, torsion: 0 },
        one_short: { axNeg: [0.037,0.043,0.048,0.051,0.055,0.057,0.059], axPos: [0.028,0.032,0.036,0.039,0.041,0.044,0.046], ayNeg: 0.037, ayPos: 0.028, torsion: 0.5 },
        two_adj:   { axNeg: [0.047,0.053,0.060,0.065,0.071,0.075,0.079], axPos: [0.035,0.040,0.045,0.049,0.053,0.056,0.060], ayNeg: 0.047, ayPos: 0.035, torsion: 0.75 },
        simply:    { axNeg: [0,0,0,0,0,0,0], axPos: [0.062,0.074,0.084,0.093,0.099,0.104,0.113], ayNeg: 0, ayPos: 0.056, torsion: 0.75 }
      };
      const TW_RATIOS = [1.0,1.1,1.2,1.3,1.4,1.5,1.75];
      function interpCoeff(r, arr) {
        if (r <= 1.0) return arr[0];
        if (r >= 1.75) return arr[arr.length - 1];
        for (let i = 0; i < TW_RATIOS.length - 1; i++) {
          if (r >= TW_RATIOS[i] && r <= TW_RATIOS[i+1]) {
            const t = (r - TW_RATIOS[i]) / (TW_RATIOS[i+1] - TW_RATIOS[i]);
            return arr[i] + t * (arr[i+1] - arr[i]);
          }
        }
        return arr[0];
      }
      function calcTwoWaySlab() {
        let lx = Math.max(1.5, parseFloat(document.getElementById('tw-lx').value) || 4);
        let ly = Math.max(lx, parseFloat(document.getElementById('tw-ly').value) || 5);
        const cond = document.getElementById('tw-cond').value;
        const ll = Math.max(1, parseFloat(document.getElementById('tw-ll').value) || 3);
        const fck = parseFloat(document.getElementById('tw-fck').value) || 25;
        const fy = parseFloat(document.getElementById('tw-fy')?.value) || 500;
        const ratio = Math.min(2.0, ly / lx);
        const dEff = Math.max(100, Math.ceil((lx * 1000) / 28 / 5) * 5);
        const D = dEff + 25;
        const wu = 1.5 * ((D / 1000) * 25 + 1.0 + ll);
        const c = TW_COEFF[cond] || TW_COEFF.two_adj;
        const axN = interpCoeff(ratio, c.axNeg), axP = interpCoeff(ratio, c.axPos);
        const ayN = c.ayNeg, ayP = c.ayPos;
        const mxN = axN * wu * lx * lx, mxP = axP * wu * lx * lx;
        const myN = ayN * wu * lx * lx, myP = ayP * wu * lx * lx;
        const astMin = 0.0012 * 1000 * D;
        const astFromM = (mu, d) => {
          if (mu <= 0) return 0;
          const term = 1 - (4.6 * mu * 1e6) / (fck * 1000 * d * d);
          return Math.max(astMin, term > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * 1000 * d : astMin * 1.5);
        };
        const spFor = (ast, barArea) => ast > 0 ? Math.min(300, Math.max(75, Math.floor((1000 * barArea) / ast / 10) * 10)) : 0;
        const astXN = astFromM(mxN, dEff), astXP = astFromM(mxP, dEff);
        const astYN = astFromM(myN, dEff - 10), astYP = astFromM(myP, dEff - 10);
        const spXN = spFor(astXN, 78.54), spXP = spFor(astXP, 78.54);
        const spYN = spFor(astYN, 50.27), spYP = spFor(astYP, 50.27);
        const astTor = c.torsion > 0 ? c.torsion * astXP : 0;
        const spTor = spFor(astTor, 50.27);

        document.getElementById('tw-ratio').textContent = `${ratio.toFixed(2)}`;
        document.getElementById('tw-d').textContent = `D = ${D} mm`;
        document.getElementById('tw-wu').textContent = `wu = ${wu.toFixed(1)} kN/m²`;
        document.getElementById('tw-deff').textContent = `dx=${dEff}, dy=${dEff - 10} mm`;
        document.getElementById('tw-ax').textContent = `${axN.toFixed(4)} / ${axP.toFixed(4)}`;
        document.getElementById('tw-ay').textContent = `${ayN.toFixed(3)} / ${ayP.toFixed(3)}`;
        document.getElementById('tw-astx').innerHTML = `${spXN ? `Top: 10mm @ ${spXN}` : 'Top: None'}<br>Bot: 10mm @ ${spXP} c/c`;
        document.getElementById('tw-mx').textContent = `Mx− ${mxN.toFixed(1)} / Mx+ ${mxP.toFixed(1)} kNm`;
        document.getElementById('tw-asty').innerHTML = `${spYN ? `Top: 8mm @ ${spYN}` : 'Top: None'}<br>Bot: 8mm @ ${spYP} c/c`;
        document.getElementById('tw-my').textContent = `My− ${myN.toFixed(1)} / My+ ${myP.toFixed(1)} kNm`;
        document.getElementById('tw-torsion').textContent = astTor > 0 ? `8mm @ ${spTor} c/c (each way)` : 'Not required (interior)';
        document.getElementById('tw-tstrip').textContent = astTor > 0 ? `Strip = ${(lx / 5).toFixed(2)} m (${Math.round(astTor)} mm²/m)` : 'All 4 edges continuous';
        const twVu = (wu * lx) / 2;
        const twTauV = (twVu * 1000) / (1000 * dEff);
        const twPt = Math.min(3.0, Math.max(0.15, (100 * astXP) / (1000 * dEff)));
        const twBeta = (0.8 * fck) / (6.89 * twPt);
        const twTauC = 0.85 * Math.sqrt(0.8 * fck) * ((Math.sqrt(1 + 5 * twBeta) - 1) / (6 * twBeta));
        const twK = D <= 150 ? 1.30 : (D <= 175 ? 1.25 : 1.20);
        const twShOk = twTauV <= twK * twTauC;
        const twLd = (lx * 1000) / dEff;
        const twLdAllow = cond === 'simply' ? 28 : 32;
        const twCk = document.getElementById('tw-checks');
        if (twCk) {
          twCk.textContent = `Shear: ${twShOk ? 'OK' : 'FAIL'} (${twTauV.toFixed(2)}/${(twK * twTauC).toFixed(2)}) • l/d: ${twLd.toFixed(1)}≤${twLdAllow}`;
          twCk.className = `text-[10px] font-bold mt-1 pt-1 border-t border-slate-200 dark:border-slate-700 ${twShOk && twLd <= twLdAllow ? 'text-emerald-600' : 'text-rose-600'}`;
        }

        const svg = document.getElementById('tw-svg');
        svg.innerHTML = `
          <rect x="40" y="25" width="180" height="95" fill="#e0f2fe" stroke="#0284c7" stroke-width="2.5"/>
          <line x1="65" y1="25" x2="65" y2="120" stroke="#16a34a" stroke-width="2"/>
          <line x1="100" y1="25" x2="100" y2="120" stroke="#16a34a" stroke-width="2"/>
          <line x1="135" y1="25" x2="135" y2="120" stroke="#16a34a" stroke-width="2"/>
          <line x1="170" y1="25" x2="170" y2="120" stroke="#16a34a" stroke-width="2"/>
          <line x1="40" y1="50" x2="220" y2="50" stroke="#7c3aed" stroke-width="1.6" stroke-dasharray="4,2"/>
          <line x1="40" y1="75" x2="220" y2="75" stroke="#7c3aed" stroke-width="1.6" stroke-dasharray="4,2"/>
          <line x1="40" y1="100" x2="220" y2="100" stroke="#7c3aed" stroke-width="1.6" stroke-dasharray="4,2"/>
          ${astTor > 0 ? `<rect x="40" y="25" width="26" height="26" fill="#fef3c7" fill-opacity="0.85" stroke="#d97706" stroke-width="1.2"/><rect x="194" y="25" width="26" height="26" fill="#fef3c7" fill-opacity="0.85" stroke="#d97706" stroke-width="1.2"/><rect x="40" y="94" width="26" height="26" fill="#fef3c7" fill-opacity="0.85" stroke="#d97706" stroke-width="1.2"/><rect x="194" y="94" width="26" height="26" fill="#fef3c7" fill-opacity="0.85" stroke="#d97706" stroke-width="1.2"/>` : ''}
          <text x="130" y="138" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">Ly = ${ly.toFixed(1)} m</text>
          <text x="18" y="75" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a" transform="rotate(-90 18 75)">Lx = ${lx.toFixed(1)} m</text>`;
      }
      ['tw-lx','tw-ly','tw-cond','tw-ll','tw-fck','tw-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcTwoWaySlab));

      // Dog-Legged Staircase Design
      function calcStaircase() {
        const fh = Math.max(2.4, parseFloat(document.getElementById('st-fh').value) || 3.0);
        const R = Math.max(120, parseFloat(document.getElementById('st-riser').value) || 150);
        const T = Math.max(220, parseFloat(document.getElementById('st-tread').value) || 250);
        const land = Math.max(0.8, parseFloat(document.getElementById('st-land').value) || 1.2);
        const ll = Math.max(2, parseFloat(document.getElementById('st-ll').value) || 3.0);
        const cover = Math.max(15, parseFloat(document.getElementById('st-cover')?.value) || 20);
        const fck = parseFloat(document.getElementById('st-fck').value) || 25;
        const fy = parseFloat(document.getElementById('st-fy')?.value) || 500;
        const nRisers = Math.ceil(((fh * 1000) / 2) / R);
        const nTreads = Math.max(1, nRisers - 1);
        const going = (nTreads * T) / 1000;
        const effSpan = going + land;
        const D = Math.max(125, Math.ceil((effSpan * 1000) / 20 / 5) * 5);
        const dEff = D - cover - 6;
        const hyp = Math.sqrt(R * R + T * T) / T;
        const dlSlope = (D / 1000) * 25 * hyp + (0.5 * (R / 1000) * 25) + 1.0;
        const wu = 1.5 * (dlSlope + ll);
        const mu = (wu * effSpan * effSpan) / 8;
        const vu = (wu * effSpan) / 2;
        const astMin = 0.0012 * 1000 * D;
        const term = 1 - (4.6 * mu * 1e6) / (fck * 1000 * dEff * dEff);
        const astReq = term > 0 ? Math.max(astMin, ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * 1000 * dEff) : astMin * 1.5;
        const spMain = Math.min(250, Math.max(75, Math.floor((1000 * 113.1) / astReq / 10) * 10));
        const astProv = (1000 * 113.1) / spMain;
        const spDist = Math.min(300, Math.max(120, Math.floor((1000 * 50.27) / astMin / 10) * 10));
        // Shear check (IS 456 Cl. 40.2.1.1)
        const tauV = (vu * 1000) / (1000 * dEff);
        const pt = Math.min(3.0, Math.max(0.15, (100 * astProv) / (1000 * dEff)));
        const beta = (0.8 * fck) / (6.89 * pt);
        const tauC = 0.85 * Math.sqrt(0.8 * fck) * ((Math.sqrt(1 + 5 * beta) - 1) / (6 * beta));
        const kSlab = D <= 150 ? 1.30 : (D <= 175 ? 1.25 : (D <= 200 ? 1.20 : (D <= 250 ? 1.10 : 1.00)));
        const tauCAllow = kSlab * tauC;
        const shearOk = tauV <= tauCAllow;
        // Deflection check (IS 456 Cl. 23.2.1)
        const fs = 0.58 * fy * (astReq / astProv);
        const mf = Math.max(0.8, Math.min(2.0, 1 / (0.225 + 0.00322 * fs + 0.625 * Math.log10(pt))));
        const allowLD = 20 * mf;
        const actualLD = (effSpan * 1000) / dEff;
        const deflOk = actualLD <= allowLD;

        document.getElementById('st-nrisers').textContent = `${nRisers} nos`;
        document.getElementById('st-ntreads').textContent = `${nTreads} treads / flight`;
        document.getElementById('st-span').textContent = `L = ${effSpan.toFixed(2)} m`;
        document.getElementById('st-waist').textContent = `Waist D = ${D} mm (d = ${dEff})`;
        document.getElementById('st-mu').textContent = `${mu.toFixed(1)} kNm/m`;
        document.getElementById('st-ast-step').textContent = `Req: ${Math.round(astReq)} / Prov: ${Math.round(astProv)} mm²/m`;
        document.getElementById('st-main').textContent = `12mm @ ${spMain} c/c`;
        document.getElementById('st-dist').textContent = `Dist: 8mm @ ${spDist} c/c`;
        const shEl = document.getElementById('st-shear');
        shEl.textContent = shearOk ? 'PASS' : 'FAIL (Inc. D)';
        shEl.className = `text-sm font-extrabold mt-1 ${shearOk ? 'text-emerald-600' : 'text-rose-600'}`;
        document.getElementById('st-shear-sub').textContent = `${tauV.toFixed(2)} vs ${tauCAllow.toFixed(2)} MPa`;
        const dfEl = document.getElementById('st-defl');
        dfEl.textContent = deflOk ? 'PASS' : 'FAIL (Inc. D)';
        dfEl.className = `text-sm font-extrabold mt-1 ${deflOk ? 'text-emerald-600' : 'text-rose-600'}`;
        document.getElementById('st-defl-sub').textContent = `${actualLD.toFixed(1)} vs allow ${allowLD.toFixed(1)}`;
        const svg = document.getElementById('st-svg');
        let pts = '20,125 ';
        const stepsDraw = Math.min(8, nRisers);
        const sw = 150 / stepsDraw, sh = 85 / stepsDraw;
        for (let i = 0; i < stepsDraw; i++) {
          const x = 20 + i * sw, y = 125 - i * sh;
          pts += `${x},${y - sh} ${x + sw},${y - sh} `;
        }
        pts += `235,${125 - stepsDraw * sh} 235,${135 - stepsDraw * sh} 185,${135 - stepsDraw * sh} 30,138 20,138`;
        svg.innerHTML = `<polygon points="${pts}" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.8"/><text x="130" y="20" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0369a1">${nRisers}R (${R}mm) • ${nTreads}T (${T}mm) • Waist ${D}mm</text>`;
      }
      ['st-fh','st-riser','st-tread','st-land','st-ll','st-cover','st-fck','st-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcStaircase));

      // Paint, Tiles & Flooring Calculator
      function calcFinishing() {
        const L = Math.max(1, parseFloat(document.getElementById('fn-len').value) || 5);
        const W = Math.max(1, parseFloat(document.getElementById('fn-wid').value) || 4);
        const H = Math.max(2, parseFloat(document.getElementById('fn-ht').value) || 3);
        const tileArea = parseFloat(document.getElementById('fn-tile').value) || 0.36;
        const coats = parseFloat(document.getElementById('fn-coats').value) || 2;
        const tRate = Math.max(0, parseFloat(document.getElementById('fn-trate').value) || 65);
        const floorArea = L * W;
        const tiles = Math.ceil((floorArea / tileArea) * 1.10);
        const boxes = Math.ceil(tiles / 4);
        const groutKg = Math.ceil(floorArea * 0.45);
        const paintAreaM2 = 2 * (L + W) * H + floorArea; // walls + ceiling
        const paintAreaSqft = paintAreaM2 * 10.764;
        const paintL = Math.ceil((paintAreaSqft * coats) / 130); // ~130 sqft/L per coat
        const primerL = Math.ceil(paintAreaSqft / 110);
        const cost = (floorArea * 10.764 * 1.10 * tRate) + (paintL * 320) + (primerL * 160);
        document.getElementById('fn-tiles').textContent = `${tiles} tiles`;
        document.getElementById('fn-boxes').textContent = `≈ ${boxes} boxes (4 pcs/box)`;
        document.getElementById('fn-grout').textContent = `${groutKg} kg`;
        document.getElementById('fn-area').textContent = `Floor: ${(floorArea * 10.764).toFixed(0)} sq.ft`;
        document.getElementById('fn-paint').textContent = `${paintL} L`;
        document.getElementById('fn-primer').textContent = `Primer: ${primerL} L (${coats} coats)`;
        document.getElementById('fn-cost').textContent = `₹${Math.round(cost).toLocaleString()}`;
      }
      ['fn-len','fn-wid','fn-ht','fn-tile','fn-coats','fn-trate'].forEach((id) => document.getElementById(id).addEventListener('input', calcFinishing));

      // Excavation & Earthwork Volume
      function calcExcavation() {
        const L = Math.max(0.5, parseFloat(document.getElementById('ex-l').value) || 2.5);
        const W = Math.max(0.5, parseFloat(document.getElementById('ex-w').value) || 2.0);
        const D = Math.max(0.3, parseFloat(document.getElementById('ex-d').value) || 1.8);
        const nos = Math.max(1, parseInt(document.getElementById('ex-nos').value, 10) || 1);
        const swell = parseFloat(document.getElementById('ex-swell').value) || 25;
        const cap = parseFloat(document.getElementById('ex-cap').value) || 2.8;
        const bank = L * W * D * nos;
        const loose = bank * (1 + swell / 100);
        const trips = Math.ceil(loose / cap);
        const cost = bank * 180;
        document.getElementById('ex-bank').textContent = `${bank.toFixed(2)} m³`;
        document.getElementById('ex-bank-cft').textContent = `${(bank * 35.315).toFixed(0)} CFT`;
        document.getElementById('ex-loose').textContent = `${loose.toFixed(2)} m³`;
        document.getElementById('ex-loose-cft').textContent = `${(loose * 35.315).toFixed(0)} CFT`;
        document.getElementById('ex-trips').textContent = `${trips} trips`;
        document.getElementById('ex-cost').textContent = `₹${Math.round(cost).toLocaleString()}`;
      }
      ['ex-l','ex-w','ex-d','ex-nos','ex-swell','ex-cap'].forEach((id) => document.getElementById(id).addEventListener('input', calcExcavation));

      
      // Seismic (IS 1893:2016) & Wind (IS 875 Part 3:2015)
      function calcSeismic() {
        const Z = parseFloat(document.getElementById('eq-zone').value) || 0.24;
        const I = parseFloat(document.getElementById('eq-imp').value) || 1.0;
        const R = parseFloat(document.getElementById('eq-r').value) || 5.0;
        const soil = document.getElementById('eq-soil')?.value || 'medium';
        const T = Math.max(0.05, parseFloat(document.getElementById('eq-t')?.value) || 0.45);
        const dl = Math.max(0, parseFloat(document.getElementById('eq-dl')?.value) || 4200);
        const ll = Math.max(0, parseFloat(document.getElementById('eq-ll')?.value) || 1600);
        const llPct = parseFloat(document.getElementById('eq-ll-int')?.value) || 0.25;
        // IS 1893:2016 Cl. 6.4.2 spectrum
        let sag = 2.5;
        if (soil === 'rock') {
          sag = T <= 0.10 ? 1 + 15 * T : (T <= 0.40 ? 2.5 : 1.0 / T);
        } else if (soil === 'medium') {
          sag = T <= 0.10 ? 1 + 15 * T : (T <= 0.55 ? 2.5 : 1.36 / T);
        } else {
          sag = T <= 0.10 ? 1 + 15 * T : (T <= 0.67 ? 2.5 : 1.67 / T);
        }
        sag = Math.max(0.3, Math.min(2.5, sag));
        const W = dl + llPct * ll;
        const Ah = (Z / 2) * (I / R) * sag;
        const VbShear = Ah * W;
        // IS 875 Part 3:2015 k2 table (heights: 10, 15, 20, 30, 50, 100 m)
        const VbWind = parseFloat(document.getElementById('wd-vb').value) || 47;
        const cat = parseInt(document.getElementById('wd-cat')?.value || '2', 10);
        const h = Math.max(5, Math.min(100, parseFloat(document.getElementById('wd-ht')?.value) || 15));
        const k1 = parseFloat(document.getElementById('wd-k1')?.value) || 1.0;
        const cp = parseFloat(document.getElementById('wd-cp')?.value) || 1.2;
        const area = Math.max(1, parseFloat(document.getElementById('wd-area')?.value) || 150);
        const hPts = [10, 15, 20, 30, 50, 100];
        const k2Tbl = {
          1: [1.05, 1.09, 1.12, 1.15, 1.20, 1.26],
          2: [1.00, 1.05, 1.07, 1.12, 1.17, 1.24],
          3: [0.91, 0.97, 1.01, 1.06, 1.12, 1.20],
          4: [0.80, 0.80, 0.80, 0.97, 1.10, 1.15]
        };
        const arr = k2Tbl[cat] || k2Tbl[2];
        let k2 = arr[0];
        if (h >= 100) k2 = arr[5];
        else if (h > 10) {
          for (let i = 0; i < hPts.length - 1; i++) {
            if (h >= hPts[i] && h <= hPts[i + 1]) {
              k2 = arr[i] + ((h - hPts[i]) / (hPts[i + 1] - hPts[i])) * (arr[i + 1] - arr[i]);
              break;
            }
          }
        }
        const k3 = parseFloat(document.getElementById('wd-k3')?.value) || 1.0;
        const k4 = parseFloat(document.getElementById('wd-k4')?.value) || 1.0;
        const Vz = VbWind * k1 * k2 * k3 * k4;
        const pz = 0.6 * Vz * Vz;
        const Fwind = (cp * area * pz) / 1000;

        document.getElementById('eq-ah').textContent = `Ah = ${Ah.toFixed(4)}`;
        document.getElementById('eq-sag-sub').textContent = `Auto Sa/g = ${sag.toFixed(2)} (${soil}, T=${T}s)`;
        document.getElementById('eq-vbshear').textContent = `${VbShear.toFixed(1)} kN`;
        document.getElementById('eq-w-sub').textContent = `W = ${Math.round(dl)} + ${Math.round(llPct * 100)}%×${Math.round(ll)} = ${Math.round(W)} kN`;
        const eqH = Math.max(6, parseFloat(document.getElementById('eq-ht')?.value) || 15);
        const eqN = Math.max(2, Math.min(12, parseInt(document.getElementById('eq-n')?.value || '5', 10)));
        const Ta = 0.075 * Math.pow(eqH, 0.75);
        const taEl = document.getElementById('eq-ta-out');
        if (taEl) taEl.textContent = `Auto Ta = 0.075·H^0.75 = ${Ta.toFixed(3)} s (RC frame)`;
        const wi = W / eqN;
        let sumWh2 = 0;
        const flrs = [];
        for (let i = 1; i <= eqN; i++) {
          const hi = (eqH / eqN) * i;
          const wh2 = wi * hi * hi;
          sumWh2 += wh2;
          flrs.push({ i, hi, wi, wh2 });
        }
        const qt = document.getElementById('eq-qi-tbl');
        if (qt) qt.innerHTML = flrs.slice().reverse().map((f) => {
          const qi = VbShear * (f.wh2 / sumWh2);
          return `<tr><td class="p-1.5 font-sans font-semibold">${f.i === eqN ? 'Roof' : 'Floor ' + f.i}</td><td class="p-1.5 text-right">${f.hi.toFixed(1)}</td><td class="p-1.5 text-right">${Math.round(f.wi)}</td><td class="p-1.5 text-right font-bold text-rose-600">${qi.toFixed(1)}</td></tr>`;
        }).join('');
        document.getElementById('wd-vz').textContent = `${Vz.toFixed(1)} m/s`;
        document.getElementById('wd-k2-sub').textContent = `k1=${k1.toFixed(2)}, auto k2=${k2.toFixed(2)} (Cat ${cat}, ${h}m)`;
        document.getElementById('wd-pz').textContent = `${(pz / 1000).toFixed(2)} kN/m²`;
        document.getElementById('wd-force').textContent = `${Fwind.toFixed(1)} kN`;
      }
      ['eq-zone','eq-imp','eq-r','eq-soil','eq-t','eq-dl','eq-ll','eq-ll-int','eq-ht','eq-n','wd-vb','wd-cat','wd-ht','wd-k1','wd-k3','wd-k4','wd-cp','wd-area']
        .forEach((id) => document.getElementById(id)?.addEventListener('input', calcSeismic));

      // AutoCAD DXF (R12 ASCII) Export for Beam
      document.getElementById('export-dxf-btn').addEventListener('click', () => {
        if (!lastResults) return;
        const r = lastResults;
        const L = r.span * 1000, D = r.depthMm;
        const lines = [
          '0','SECTION','2','ENTITIES',
          // Beam outline rectangle (mm)
          '0','LINE','8','BEAM','10','0','20','0','11',String(L),'21','0',
          '0','LINE','8','BEAM','10',String(L),'20','0','11',String(L),'21',String(D),
          '0','LINE','8','BEAM','10',String(L),'20',String(D),'11','0','21',String(D),
          '0','LINE','8','BEAM','10','0','20',String(D),'11','0','21','0',
          // Bottom tension rebar line (40mm cover)
          '0','LINE','8','REBAR','10','40','20','40','11',String(L-40),'21','40',
          // Text annotation
          '0','TEXT','8','TEXT','10','100','20',String(D+150),'40','140','1',`${r.title} (${r.widthMm}x${r.depthMm}mm, ${r.barCount}-${r.barDia}mm bars, 8mm@${r.spacingMm} c/c)`,
          '0','ENDSEC','0','EOF'
        ];
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'application/dxf' }));
        a.download = r.title.replace(/[^a-z0-9]/gi, '_').toLowerCase() + '.dxf';
        document.body.appendChild(a); a.click(); a.remove();
        showToast('AutoCAD DXF exported!');
      });

      // Share Beam Config JSON (copy to clipboard)
      document.getElementById('share-beam-btn').addEventListener('click', () => {
        if (!lastResults) return;
        const payload = JSON.stringify({
          title: lastResults.title, beamType: lastResults.beamType, span: lastResults.span,
          widthMm: lastResults.widthMm, depthMm: lastResults.depthMm, fck: lastResults.fck, fy: lastResults.fy,
          pointLoads: lastResults.pointLoads, udls: lastResults.udls
        });
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(payload).then(() => showToast('Beam config copied! Share with teammates.')).catch(() => showToast('Copied JSON ready.', 'info'));
        } else {
          const ta = document.createElement('textarea'); ta.value = payload; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (e) {} ta.remove();
          showToast('Beam config copied!');
        }
      });

      // Import Shared Beam Modal
      const importModal = document.getElementById('import-modal');
      document.getElementById('import-json-btn').addEventListener('click', () => importModal.classList.remove('hidden'));
      document.getElementById('close-import-modal').addEventListener('click', () => importModal.classList.add('hidden'));
      document.getElementById('do-import-btn').addEventListener('click', () => {
        try {
          const data = JSON.parse(document.getElementById('import-json-text').value);
          if (data.title) document.getElementById('project-title').value = data.title;
          if (data.beamType) document.getElementById('beam-type').value = data.beamType;
          if (data.span) document.getElementById('beam-span').value = data.span;
          if (data.widthMm) document.getElementById('beam-width').value = data.widthMm;
          if (data.depthMm) document.getElementById('beam-depth').value = data.depthMm;
          if (Array.isArray(data.pointLoads)) pointLoads = data.pointLoads.map((p,i) => ({ id:'imp_p_'+i+Date.now(), magnitude:p.magnitude, position:p.position }));
          if (Array.isArray(data.udls)) udls = data.udls.map((u,i) => ({ id:'imp_u_'+i+Date.now(), intensity:u.intensity, start:u.start, end:u.end }));
          renderLoadInputs(); runAnalysis(); importModal.classList.add('hidden'); switchPanel('analyzer');
          showToast('Shared beam loaded!');
        } catch (e) {
          showToast('Invalid JSON snippet.', 'error');
        }
      });

      // Export Combined BOQ CSV
      document.getElementById('export-boq-btn').addEventListener('click', () => {
        if (!currentUser) return;
        const hist = getHistory(currentUser.email);
        const rows = [['Item','Beam_Type','Span_m','Size_mm','Max_SF_kN','Max_BM_kNm','Ast_mm2','Status']];
        hist.forEach((h) => rows.push([h.title, h.beamType, h.span, `${h.widthMm}x${h.depthMm}`, h.maxSf, h.maxBm, Math.round(h.astMm2||0), h.status]));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([rows.map((x) => x.join(',')).join('\n')], { type: 'text/csv' }));
        a.download = 'beamlab_boq_summary.csv';
        document.body.appendChild(a); a.click(); a.remove();
        showToast('BOQ CSV exported!');
      });

      // Forgot Password Modal (Real Email OTP API + local fallback)
      const forgotModal = document.getElementById('forgot-modal');
      const fpStep1 = document.getElementById('forgot-step1-form');
      const fpStep2 = document.getElementById('forgot-form');
      const fpStatus = document.getElementById('fp-status');
      document.getElementById('forgot-pw-btn').addEventListener('click', () => {
        fpStep1.classList.remove('hidden'); fpStep2.classList.add('hidden');
        forgotModal.classList.remove('hidden');
      });
      document.getElementById('close-forgot-modal').addEventListener('click', () => forgotModal.classList.add('hidden'));
      document.getElementById('fp-back-btn').addEventListener('click', () => {
        fpStep2.classList.add('hidden'); fpStep1.classList.remove('hidden');
      });
      fpStep1.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('fp-email').value.trim().toLowerCase();
        try {
          const res = await fetch('/api/auth/request-otp', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
          });
          const data = await res.json();
          if (!res.ok) { showToast(data.error || 'Could not send OTP.', 'error'); return; }
          fpStatus.textContent = data.message || 'OTP sent! Enter the 6-digit code below.';
          fpStep1.classList.add('hidden'); fpStep2.classList.remove('hidden');
          showToast(data.message || 'OTP requested.');
        } catch {
          fpStatus.textContent = 'Running offline (no Flask backend). Resetting locally.';
          fpStep1.classList.add('hidden'); fpStep2.classList.remove('hidden');
        }
      });
      fpStep2.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('fp-email').value.trim().toLowerCase();
        const otp = document.getElementById('fp-otp').value.trim();
        const newPassword = document.getElementById('fp-newpw').value;
        try {
          const res = await fetch('/api/auth/verify-otp-reset', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, otp, newPassword })
          });
          const data = await res.json();
          if (!res.ok) { showToast(data.error || 'OTP verification failed.', 'error'); return; }
          forgotModal.classList.add('hidden');
          showToast('Password updated via OTP! Please sign in.');
        } catch {
          const users = getUsers();
          if (!users[email]) { showToast('No account found with that email.', 'error'); return; }
          users[email].passHash = hashPass(newPassword);
          saveUsers(users);
          forgotModal.classList.add('hidden');
          showToast('Password updated locally! You can sign in now.');
        }
      });

      // Google OAuth 2.0 Sign-In (auto-retry loader; hidden cleanly if unconfigured)
      async function initGoogleSignIn() {
        try {
          const res = await fetch('/api/auth/google-config', { cache: 'no-store' });
          if (!res.ok) return;
          const cfg = await res.json();
          if (!cfg.enabled || !cfg.clientId) return;

          const renderBtn = () => {
            if (!window.google?.accounts?.id) return false;
            window.google.accounts.id.initialize({
              client_id: cfg.clientId,
              callback: async (response) => {
                const vr = await fetch('/api/auth/google', {
                  method: 'POST', headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ credential: response.credential })
                });
                const d = await vr.json();
                if (!vr.ok) { showToast(d.error || 'Google Sign-In failed.', 'error'); return; }
                enterDashboard(d.user);
                showToast('Signed in with Google!');
              }
            });
            const opt = { theme: 'outline', size: 'large', width: 320 };
            window.google.accounts.id.renderButton(document.getElementById('google-signin-login'), opt);
            window.google.accounts.id.renderButton(document.getElementById('google-signin-reg'), opt);
            return true;
          };

          if (!renderBtn()) {
            let tries = 0;
            const timer = setInterval(() => {
              tries++;
              if (renderBtn() || tries >= 20) clearInterval(timer);
            }, 500);
          }
        } catch {}
      }
      initGoogleSignIn();

            // Advanced Structural Calculators (Load Combos, Retaining Wall, Torsion, Biaxial Column)
      function calcAdvanced() {
        const dl = parseFloat(document.getElementById('lc-dl')?.value) || 0;
        const ll = parseFloat(document.getElementById('lc-ll')?.value) || 0;
        const eq = parseFloat(document.getElementById('lc-eq')?.value) || 0;
        const wl = parseFloat(document.getElementById('lc-wl')?.value) || 0;
        const combos = [
          ['1.5(DL + LL)', 1.5 * (dl + ll)],
          ['1.5(DL + EQ)', 1.5 * (dl + eq)],
          ['1.5(DL - EQ)', 1.5 * (dl - eq)],
          ['1.5(DL + WL)', 1.5 * (dl + wl)],
          ['1.5(DL - WL)', 1.5 * (dl - wl)],
          ['1.2(DL + LL + EQ)', 1.2 * (dl + ll + eq)],
          ['1.2(DL + LL - EQ)', 1.2 * (dl + ll - eq)],
          ['1.2(DL + LL + WL)', 1.2 * (dl + ll + wl)],
          ['1.2(DL + LL - WL)', 1.2 * (dl + ll - wl)],
          ['0.9DL + 1.5EQ', 0.9 * dl + 1.5 * eq],
          ['0.9DL - 1.5EQ', 0.9 * dl - 1.5 * eq],
          ['0.9DL + 1.5WL', 0.9 * dl + 1.5 * wl],
          ['0.9DL - 1.5WL', 0.9 * dl - 1.5 * wl],
        ];
        const maxVal = Math.max(...combos.map((c) => Math.abs(c[1])));
        const lcEl = document.getElementById('lc-results');
        if (lcEl) {
          lcEl.innerHTML = combos.map(([name, val]) => {
            const gov = Math.abs(val) === maxVal && maxVal > 0;
            return `<div class="rounded-lg p-2.5 flex items-center justify-between ${gov ? 'bg-sky-600 text-white font-bold' : 'bg-slate-100 dark:bg-slate-800'}"><span>${name}</span><span class="font-mono">${val.toFixed(1)}</span></div>`;
          }).join('');
        }

        // Retaining Wall (Rankine) with Bearing Pressure, Eccentricity & W/Pa/Moments table
        const H = Math.max(1, parseFloat(document.getElementById('rw-h')?.value) || 4);
        const gam = Math.max(10, parseFloat(document.getElementById('rw-gamma')?.value) || 18);
        const phi = Math.max(10, Math.min(45, parseFloat(document.getElementById('rw-phi')?.value) || 30));
        const mu = Math.max(0.2, parseFloat(document.getElementById('rw-mu')?.value) || 0.55);
        const B = Math.max(0.8, parseFloat(document.getElementById('rw-b')?.value) || 2.8);
        const sbc = Math.max(50, parseFloat(document.getElementById('rw-sbc')?.value) || 180);
        const fosMode = document.getElementById('rw-fos-mode')?.value || 'is14458';
        const reqSlide = fosMode === 'is456' ? 1.4 : 1.5;
        const reqOT = fosMode === 'is456' ? 1.4 : 2.0;

        const phiRad = (phi * Math.PI) / 180;
        const Ka = (1 - Math.sin(phiRad)) / (1 + Math.sin(phiRad));
        const qSur = Math.max(0, parseFloat(document.getElementById('rw-q')?.value) || 0);
        const PaSoil = 0.5 * Ka * gam * H * H;
        const Pq = Ka * qSur * H;
        const Pa = PaSoil + Pq;
        const Mot = PaSoil * (H / 3) + Pq * (H / 2);
        const stemMu = 1.5 * (PaSoil * (H / 3) + Pq * (H / 2));
        const stemD = Math.max(200, Math.ceil((H * 1000) / 11 / 25) * 25) - 50;
        const stemAst = Math.max(0.0012 * 1000 * (stemD + 50), (stemMu * 1e6) / (0.87 * 500 * 0.85 * stemD));
        const W_conc = 0.14 * B * H * 25;
        const armConc = 0.42 * B;
        const MrConc = W_conc * armConc;
        const W_soil = 0.55 * B * H * gam;
        const armSoil = 0.70 * B;
        const MrSoil = W_soil * armSoil;
        const W_total = W_conc + W_soil;
        const Mr = MrConc + MrSoil;
        const fosSlide = (mu * W_total) / Pa;
        const fosOT = Mr / Mot;
        const xBar = (Mr - Mot) / W_total;
        const ecc = Math.abs(B / 2 - xBar);
        const pMax = (W_total / B) * (1 + (6 * ecc) / B);
        const pMin = (W_total / B) * (1 - (6 * ecc) / B);
        const eccOk = ecc <= B / 6;
        const sbcOk = pMax <= sbc;
        const stemMm = Math.max(200, Math.ceil((H * 1000) / 11 / 25) * 25);

        if (document.getElementById('rw-pa')) {
          document.getElementById('rw-pa').textContent = `${Ka.toFixed(3)} / ${Pa.toFixed(1)}`;
          const slEl = document.getElementById('rw-slide');
          slEl.textContent = `${fosSlide.toFixed(2)} ${fosSlide >= reqSlide ? 'PASS' : 'FAIL'}`;
          slEl.className = `text-sm font-extrabold ${fosSlide >= reqSlide ? 'text-emerald-600' : 'text-rose-600'}`;
          const otEl = document.getElementById('rw-ot');
          otEl.textContent = `${fosOT.toFixed(2)} ${fosOT >= reqOT ? 'PASS' : 'FAIL'}`;
          otEl.className = `text-sm font-extrabold ${fosOT >= reqOT ? 'text-emerald-600' : 'text-rose-600'}`;
          const eccEl = document.getElementById('rw-ecc');
          eccEl.textContent = `${ecc.toFixed(2)}m ${eccOk ? '≤B/6 OK' : '>B/6!'}`;
          eccEl.className = `text-sm font-extrabold ${eccOk ? 'text-emerald-600' : 'text-rose-600'}`;
          const toeProj = 0.30 * B, heelProj = 0.56 * B;
        const toeMu = 1.5 * Math.max(10, pMax * toeProj * toeProj / 2);
        const heelMu = 1.5 * Math.max(10, (gam * H * heelProj * heelProj / 2) - (pMin * heelProj * heelProj / 2));
        const toeAst = Math.max(0.0012 * 1000 * (stemD + 50), (toeMu * 1e6) / (0.87 * 500 * 0.85 * stemD));
        const heelAst = Math.max(0.0012 * 1000 * (stemD + 50), (heelMu * 1e6) / (0.87 * 500 * 0.85 * stemD));
        document.getElementById('rw-stem').textContent = `${stemMm}mm (S:${Math.round(stemAst)} T:${Math.round(toeAst)} H:${Math.round(heelAst)} mm²/m)`;
          const tbl = document.getElementById('rw-table');
          if (tbl) {
            tbl.innerHTML = `
              <tr><td class="p-2 font-sans">Concrete (Stem + Base)</td><td class="p-2 text-right">${W_conc.toFixed(1)}</td><td class="p-2 text-right">${armConc.toFixed(2)}</td><td class="p-2 text-right">${MrConc.toFixed(1)}</td><td class="p-2 text-right font-sans text-slate-500">p<sub>max</sub> = ${pMax.toFixed(1)} kN/m²</td></tr>
              <tr><td class="p-2 font-sans">Backfill Soil</td><td class="p-2 text-right">${W_soil.toFixed(1)}</td><td class="p-2 text-right">${armSoil.toFixed(2)}</td><td class="p-2 text-right">${MrSoil.toFixed(1)}</td><td class="p-2 text-right font-sans text-slate-500">p<sub>min</sub> = ${pMin.toFixed(1)} kN/m²</td></tr>
              <tr class="bg-slate-50 dark:bg-slate-900 font-bold"><td class="p-2 font-sans">Total Resisting (W / M<sub>r</sub>)</td><td class="p-2 text-right">${W_total.toFixed(1)}</td><td class="p-2 text-right">—</td><td class="p-2 text-right">${Mr.toFixed(1)}</td><td class="p-2 text-right font-sans ${sbcOk ? 'text-emerald-600' : 'text-rose-600'}">${sbcOk ? 'PASS' : 'FAIL'} (≤ ${sbc})</td></tr>
              <tr class="text-rose-600 font-bold"><td class="p-2 font-sans">Active Thrust (P<sub>a</sub> / M<sub>ot</sub>)</td><td class="p-2 text-right">${Pa.toFixed(1)}</td><td class="p-2 text-right">${(H / 3).toFixed(2)}</td><td class="p-2 text-right">${Mot.toFixed(1)}</td><td class="p-2 text-right font-sans">e = ${ecc.toFixed(2)}m (lim ${(B/6).toFixed(2)}m)</td></tr>`;
          }
        }

        // Torsion Check (IS 456 Cl. 41)
        const vu = parseFloat(document.getElementById('tr-vu')?.value) || 0;
        const tu = parseFloat(document.getElementById('tr-tu')?.value) || 0;
        const tb = Math.max(150, parseFloat(document.getElementById('tr-b')?.value) || 300);
        const td = Math.max(150, parseFloat(document.getElementById('tr-d')?.value) || 460);
        const Ve = vu + 1.6 * (tu / (tb / 1000));
        const tauVe = (Ve * 1000) / (tb * td);
        if (document.getElementById('tr-ve')) {
          document.getElementById('tr-ve').textContent = `${Ve.toFixed(1)} kN`;
          const tEl = document.getElementById('tr-tau');
          tEl.textContent = `${tauVe.toFixed(2)} MPa ${tauVe <= 3.1 ? 'PASS' : 'FAIL'}`;
          tEl.className = `text-base font-extrabold ${tauVe <= 3.1 ? 'text-emerald-600' : 'text-rose-600'}`;
        }

        // SP 16 Biaxial Column Quick Check
        const pu = parseFloat(document.getElementById('bx-pu')?.value) || 0;
        const puz = Math.max(100, parseFloat(document.getElementById('bx-puz')?.value) || 2800);
        const mux = parseFloat(document.getElementById('bx-mux')?.value) || 0;
        const mux1 = Math.max(1, parseFloat(document.getElementById('bx-mux1')?.value) || 160);
        const muy = parseFloat(document.getElementById('bx-muy')?.value) || 0;
        const muy1 = Math.max(1, parseFloat(document.getElementById('bx-muy1')?.value) || 120);
        const ratioP = pu / puz;
        const alphaN = Math.max(1.0, Math.min(2.0, 1.0 + ((ratioP - 0.2) / 0.6) * 1.0));
        const iRatio = Math.pow(mux / mux1, alphaN) + Math.pow(muy / muy1, alphaN);
        if (document.getElementById('bx-an')) {
          document.getElementById('bx-an').textContent = alphaN.toFixed(2);
          const rEl = document.getElementById('bx-ratio');
          rEl.textContent = `${iRatio.toFixed(2)} ${iRatio <= 1.0 ? 'PASS' : 'FAIL'}`;
          rEl.className = `text-base font-extrabold ${iRatio <= 1.0 ? 'text-emerald-600' : 'text-rose-600'}`;
        }
      }
      ['lc-dl','lc-ll','lc-eq','lc-wl','rw-h','rw-gamma','rw-phi','rw-mu','rw-b','rw-sbc','rw-q','rw-fos-mode','tr-vu','tr-tu','tr-b','tr-d','bx-pu','bx-puz','bx-mux','bx-mux1','bx-muy','bx-muy1']
        .forEach((id) => document.getElementById(id)?.addEventListener('input', calcAdvanced));

      // Register Service Worker for PWA offline support (safe on Flask/HTTPS, ignored in Canvas)
      if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
        navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => { try { reg.update(); } catch {} }).catch(() => {});
      }

            // Cloud, Security & Team Hub Loader
      async function loadTeamHub() {
        try {
          const hr = await fetch('/api/health');
          if (hr.ok) {
            const h = await hr.json();
            document.getElementById('sec-db').textContent = (h.database || 'sqlite').toUpperCase();
            document.getElementById('sec-email').textContent = h.emailConfigured ? 'Live SMTP/SG' : 'Add Keys in .env';
            document.getElementById('sec-google').textContent = h.googleOAuthConfigured ? 'Enabled' : 'Add Client ID';
            document.getElementById('sec-rate').textContent = h.rateLimiting ? 'Active' : 'Off';
          }
        } catch {
          document.getElementById('sec-db').textContent = 'Local Browser';
          document.getElementById('sec-email').textContent = 'Needs Flask';
          document.getElementById('sec-google').textContent = 'Needs Flask';
          document.getElementById('sec-rate').textContent = 'Needs Flask';
        }
        try {
          const sr = await fetch('/api/team/shared');
          if (sr.ok) {
            const sd = await sr.json();
            const el = document.getElementById('shared-team-list');
            el.innerHTML = sd.items.length
              ? sd.items.map((it) => `<div class="flex items-center justify-between p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800"><div><strong class="text-slate-900 dark:text-slate-100">${it.title}</strong> · ${it.beamType.toUpperCase()} ${it.span}m · <span class="text-sky-600">${it.ownerName || 'Teammate'}</span></div><span class="font-bold ${it.status === 'PASS' ? 'text-emerald-600' : 'text-rose-600'}">${it.status}</span></div>`).join('')
              : '<div class="text-slate-400">No shared designs yet. Share one from your Flask API.</div>';
          }
        } catch {}
        try {
          const ur = await fetch('/api/team/users');
          const el = document.getElementById('team-users-list');
          if (ur.ok) {
            const ud = await ur.json();
            el.innerHTML = ud.users.map((u) => `
              <div class="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                <div><strong class="text-slate-900 dark:text-slate-100">${u.name}</strong> (${u.email})</div>
                <select data-role-uid="${u.id}" class="role-sel rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-xs">
                  <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option>
                  <option value="engineer" ${u.role === 'engineer' ? 'selected' : ''}>engineer</option>
                  <option value="viewer" ${u.role === 'viewer' ? 'selected' : ''}>viewer</option>
                </select>
              </div>`).join('');
            el.querySelectorAll('.role-sel').forEach((sel) => sel.addEventListener('change', async () => {
              const r = await fetch(`/api/team/users/${sel.dataset.roleUid}/role`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ role: sel.value })
              });
              showToast(r.ok ? 'Role updated!' : 'Role update failed.', r.ok ? 'success' : 'error');
            }));
          } else {
            el.innerHTML = '<div class="text-slate-400">Only <strong>admin</strong> accounts can manage team roles.</div>';
          }
        } catch {}
      }
      document.getElementById('team-refresh-btn')?.addEventListener('click', loadTeamHub);
      document.querySelector('[data-nav="team"]')?.addEventListener('click', loadTeamHub);

      // ─── Tab Group Switcher (for RCC Studio, Concrete Lab, Estimation, Rates) ───
      document.querySelectorAll('[data-tabgroup]').forEach((grp) => {
        const prefix = grp.dataset.tabgroup;
        grp.querySelectorAll('[data-subtab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const target = btn.dataset.subtab;
            grp.querySelectorAll('[data-subtab]').forEach((b) => {
              const active = b === btn;
              b.className = active
                ? 'subtab-btn active px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-600 text-white'
                : 'subtab-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-200 dark:bg-slate-800';
            });
            document.querySelectorAll(`[id^="${prefix}-"]`).forEach((p) => {
              p.classList.toggle('hidden', p.id !== `${prefix}-${target}`);
            });
          });
        });
      });

      // ─── RCC DESIGN STUDIO ───────────────────────────────────────────────
      function calcWSM() {
        const b = Math.max(100, parseFloat(document.getElementById('wsm-b')?.value) || 250);
        const d = Math.max(150, parseFloat(document.getElementById('wsm-d')?.value) || 450);
        const ast = Math.max(50, parseFloat(document.getElementById('wsm-ast')?.value) || 1256);
        const M = Math.max(1, parseFloat(document.getElementById('wsm-m')?.value) || 85);
        const fck = document.getElementById('wsm-fck')?.value || '25';
        const fy = document.getElementById('wsm-fy')?.value || '500';
        const sigCbcMap = { '20': 7.0, '25': 8.5, '30': 10.0 };
        const sigStMap = { '250': 140, '415': 230, '500': 275 };
        const sigCbc = sigCbcMap[fck] || 8.5;
        const sigSt = sigStMap[fy] || 275;
        const m = 280 / (3 * sigCbc);
        const kc = (m * sigCbc) / (m * sigCbc + sigSt);
        const xc = kc * d;
        const jc = 1 - kc / 3;
        const mrBal = (0.5 * sigCbc * b * xc * jc * d) / 1e6;
        // Actual neutral axis: 0.5*b*x^2 = m*Ast*(d - x)
        const qa = 0.5 * b, qb = m * ast, qc = -m * ast * d;
        const x = (-qb + Math.sqrt(qb * qb - 4 * qa * qc)) / (2 * qa);
        const j = 1 - x / (3 * d);
        let type = 'Balanced';
        let mr = mrBal;
        let ascReq = 0, ast2 = 0;
        if (x < xc - 2) { type = 'Under-Reinforced'; mr = (sigSt * ast * j * d) / 1e6; }
        else if (x > xc + 2) { type = 'Over-Reinforced'; mr = (0.5 * sigCbc * b * x * j * d) / 1e6; }
        const ok = M <= mr;
        if (!ok) {
          const m2 = M - mrBal;
          const dp = 40;
          const sigSc = 1.5 * m * sigCbc * (1 - dp / xc);
          ascReq = (m2 * 1e6) / (Math.max(100, sigSc - sigCbc) * (d - dp));
          ast2 = (m2 * 1e6) / (sigSt * (d - dp));
        }
        if (document.getElementById('wsm-mratio')) {
          document.getElementById('wsm-mratio').textContent = m.toFixed(2);
          document.getElementById('wsm-k').textContent = `k_c = ${kc.toFixed(3)}`;
          document.getElementById('wsm-x').textContent = `${x.toFixed(1)} / ${xc.toFixed(1)} mm`;
          document.getElementById('wsm-type').textContent = type;
          document.getElementById('wsm-type').className = `text-[11px] font-bold ${type === 'Over-Reinforced' ? 'text-rose-600' : 'text-sky-600'}`;
          document.getElementById('wsm-mr').textContent = `${mr.toFixed(1)} kNm`;
          document.getElementById('wsm-j').textContent = `j = ${j.toFixed(3)} | Mr,bal=${mrBal.toFixed(1)}`;
          const st = document.getElementById('wsm-status');
          st.textContent = ok ? 'SAFE' : 'DOUBLY REINF.';
          st.className = `text-base font-extrabold ${ok ? 'text-emerald-600' : 'text-rose-600'}`;
          const Vw = Math.max(0, parseFloat(document.getElementById('wsm-v')?.value) || 0);
          const tvW = (Vw * 1000) / (b * d);
          const tcMaxW = { '20': 1.8, '25': 1.9, '30': 2.2 }[fck] || 1.9;
          document.getElementById('wsm-sub').textContent = (ok ? `τv=${tvW.toFixed(2)}/${tcMaxW} MPa` : `Asc≈${Math.round(ascReq)}, Ast2≈${Math.round(ast2)} mm²`);
        }
      }
      ['wsm-b','wsm-d','wsm-ast','wsm-m','wsm-v','wsm-fck','wsm-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcWSM));

      function calcTBeam() {
        const typ = document.getElementById('tb-type')?.value || 'T';
        const l0 = Math.max(1, parseFloat(document.getElementById('tb-l0')?.value) || 6);
        const bw = Math.max(150, parseFloat(document.getElementById('tb-bw')?.value) || 300);
        const df = Math.max(75, parseFloat(document.getElementById('tb-df')?.value) || 120);
        const d = Math.max(200, parseFloat(document.getElementById('tb-d')?.value) || 550);
        const mu = Math.max(10, parseFloat(document.getElementById('tb-mu')?.value) || 420);
        const fck = parseFloat(document.getElementById('tb-fck')?.value) || 25;
        const fy = parseFloat(document.getElementById('tb-fy')?.value) || 500;
        const spMax = Math.max(bw, parseFloat(document.getElementById('tb-sp')?.value) || 3000);
        const bfRaw = typ === 'T' ? (l0 * 1000) / 6 + bw + 6 * df : (l0 * 1000) / 12 + bw + 3 * df;
        const bf = Math.min(bfRaw, spMax);
        const muf = (0.36 * fck * bf * df * (d - 0.42 * df)) / 1e6;
        const xuMaxD = 700 / (1100 + 0.87 * fy);
        const xuMax = xuMaxD * d;
        const muLim = (0.36 * fck * bw * xuMax * (d - 0.42 * xuMax) + 0.45 * fck * (bf - bw) * df * (d - df / 2)) / 1e6;
        let caseTxt = 'xu ≤ Df (NA in Flange)';
        let ast = 0;
        if (mu <= muf) {
          const term = 1 - (4.6 * mu * 1e6) / (fck * bf * d * d);
          ast = term > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * bf * d : 0;
        } else {
          caseTxt = mu <= muLim ? 'xu > Df (NA in Web)' : 'Over-Reinf. (Inc. d)';
          const astFlange = (0.45 * fck * (bf - bw) * df) / (0.87 * fy);
          const muWeb = Math.max(0, mu - (0.45 * fck * (bf - bw) * df * (d - df / 2)) / 1e6);
          const term = 1 - (4.6 * muWeb * 1e6) / (fck * bw * d * d);
          const astWeb = term > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * bw * d : ((0.5 * fck) / fy) * 0.5 * bw * d;
          ast = astFlange + astWeb;
        }
        const n20 = Math.max(2, Math.ceil(ast / 314.16));
        if (document.getElementById('tb-bf')) {
          document.getElementById('tb-bf').textContent = `${Math.round(bf)} mm`;
          document.getElementById('tb-muf').textContent = `${muf.toFixed(1)} kNm`;
          document.getElementById('tb-case').textContent = caseTxt;
          document.getElementById('tb-mulim').textContent = `${muLim.toFixed(1)} kNm`;
          document.getElementById('tb-ast').textContent = `${Math.round(ast)} mm²`;
          document.getElementById('tb-bars').textContent = `Provide ${n20} – 20mm Ø (${Math.round(n20 * 314.16)} mm²)`;
        }
      }
      ['tb-type','tb-l0','tb-sp','tb-bw','tb-df','tb-d','tb-mu','tb-fck','tb-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcTBeam));

      function calcLd() {
        const dia = parseFloat(document.getElementById('ld-dia')?.value) || 16;
        const fck = document.getElementById('ld-fck')?.value || '25';
        const fy = parseFloat(document.getElementById('ld-fy')?.value) || 500;
        const mode = document.getElementById('ld-mode')?.value || 'tension';
        const tbdBase = { '20': 1.2, '25': 1.4, '30': 1.5, '35': 1.7, '40': 1.9 }[fck] || 1.4;
        const hysd = fy >= 415 ? 1.6 : 1.0;
        const comp = mode === 'compression' ? 1.25 : 1.0;
        const tbd = tbdBase * hysd * comp;
        const sig = 0.87 * fy;
        const ld = (dia * sig) / (4 * tbd);
        if (document.getElementById('ld-tbd')) {
          document.getElementById('ld-tbd').textContent = `${tbd.toFixed(2)} MPa`;
          document.getElementById('ld-sig').textContent = `${sig.toFixed(1)} MPa`;
          document.getElementById('ld-val').textContent = `${Math.ceil(ld)} mm`;
          document.getElementById('ld-ratio').textContent = `${Math.ceil(ld / dia)}φ`;
        }
      }
      ['ld-dia','ld-fck','ld-fy','ld-mode'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcLd));

      function calcRectFooting() {
        const P = Math.max(50, parseFloat(document.getElementById('rft-p')?.value) || 1200);
        const sbc = Math.max(30, parseFloat(document.getElementById('rft-sbc')?.value) || 180);
        const cb = Math.max(200, parseFloat(document.getElementById('rft-cb')?.value) || 300);
        const cd = Math.max(200, parseFloat(document.getElementById('rft-cd')?.value) || 500);
        const rat = Math.max(1.1, parseFloat(document.getElementById('rft-ratio')?.value) || 1.4);
        const D = Math.max(250, parseFloat(document.getElementById('rft-d')?.value) || 550);
        const fck = parseFloat(document.getElementById('rft-fck')?.value) || 25;
        const fy = parseFloat(document.getElementById('rft-fy')?.value) || 500;
        const tot = P * 1.1;
        const area = tot / sbc;
        const B = Math.ceil(Math.sqrt(area / rat) * 10) / 10;
        const L = Math.ceil(B * rat * 10) / 10;
        const qAct = tot / (B * L);
        const qU = (1.5 * P) / (B * L);
        const dEff = D - 56;
        const pL = Math.max(0.1, (L - cd / 1000) / 2);
        const pB = Math.max(0.1, (B - cb / 1000) / 2);
        const muL = qU * B * pL * pL / 2;
        const muB = qU * L * pB * pB / 2;
        const spFromM = (mu, widthM) => {
          const t = 1 - (4.6 * mu * 1e6) / (fck * widthM * 1000 * dEff * dEff);
          const ast = Math.max(0.0012 * widthM * 1000 * D, t > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(t)) * widthM * 1000 * dEff : 0.002 * widthM * 1000 * D);
          return Math.min(300, Math.max(75, Math.floor((widthM * 1000 * 113.1) / ast / 10) * 10));
        };
        const bo = 2 * ((cb + dEff) + (cd + dEff));
        const vuP = Math.max(0, qU * (B * L - ((cb + dEff) * (cd + dEff)) / 1e6));
        const tauP = (vuP * 1000) / (bo * dEff);
        const tauAllow = 0.25 * Math.sqrt(fck);
        if (document.getElementById('rft-size')) {
          document.getElementById('rft-size').textContent = `${B.toFixed(1)} × ${L.toFixed(1)} m`;
          document.getElementById('rft-qact').textContent = `q_act = ${qAct.toFixed(1)} ≤ ${sbc} kN/m²`;
          document.getElementById('rft-mul').textContent = `${muL.toFixed(1)} kNm`;
          document.getElementById('rft-stl').textContent = `12mm @ ${spFromM(muL, B)} c/c`;
          document.getElementById('rft-mub').textContent = `${muB.toFixed(1)} kNm`;
          document.getElementById('rft-stb').textContent = `12mm @ ${spFromM(muB, L)} c/c`;
          const pw = document.getElementById('rft-punch');
          pw.textContent = tauP <= tauAllow ? 'PASS' : 'FAIL (Inc. D)';
          pw.className = `text-base font-extrabold ${tauP <= tauAllow ? 'text-emerald-600' : 'text-rose-600'}`;
          document.getElementById('rft-psub').textContent = `${tauP.toFixed(2)} vs ${tauAllow.toFixed(2)} MPa`;
        }
      }
      ['rft-p','rft-sbc','rft-cb','rft-cd','rft-ratio','rft-d','rft-fck','rft-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcRectFooting));

      function calcContinuous() {
        const l = Math.max(1, parseFloat(document.getElementById('cb-span')?.value) || 5);
        const wd = Math.max(0, parseFloat(document.getElementById('cb-wd')?.value) || 18);
        const wl = Math.max(0, parseFloat(document.getElementById('cb-wl')?.value) || 12);
        const bmRows = [
          ['Near middle of end span', 1/12, 1/10],
          ['At middle of interior span', 1/16, 1/12],
          ['Support next to end support', -1/10, -1/9],
          ['Other interior supports', -1/12, -1/9],
        ];
        const sfRows = [
          ['At end support', 0.40, 0.45],
          ['Outer side of 1st interior support', 0.60, 0.60],
          ['Inner side of 1st interior support', 0.55, 0.60],
          ['Other interior supports', 0.50, 0.60],
        ];
        const bmT = document.getElementById('cb-bm-tbl');
        if (bmT) bmT.innerHTML = bmRows.map(([lbl, cD, cL]) => `<tr><td class="p-2 font-sans">${lbl}</td><td class="p-2 text-right">${cD.toFixed(3)}</td><td class="p-2 text-right">${cL.toFixed(3)}</td><td class="p-2 text-right font-bold text-sky-600">${((cD * wd + cL * wl) * l * l).toFixed(1)}</td></tr>`).join('');
        const sfT = document.getElementById('cb-sf-tbl');
        if (sfT) sfT.innerHTML = sfRows.map(([lbl, cD, cL]) => `<tr><td class="p-2 font-sans">${lbl}</td><td class="p-2 text-right">${cD.toFixed(2)}</td><td class="p-2 text-right">${cL.toFixed(2)}</td><td class="p-2 text-right font-bold text-emerald-600">${((cD * wd + cL * wl) * l).toFixed(1)}</td></tr>`).join('');
      }
      ['cb-span','cb-wd','cb-wl'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcContinuous));

      // ─── CONCRETE TECH LAB ───────────────────────────────────────────────
      const SV_SIEVES = [
        { label: '4.75 mm', def: 15 }, { label: '2.36 mm', def: 75 }, { label: '1.18 mm', def: 185 },
        { label: '600 µm', def: 265 }, { label: '300 µm', def: 310 }, { label: '150 µm', def: 120 }, { label: 'Pan', def: 30 }
      ];
      function initSieveTable() {
        const tb = document.getElementById('sv-tbody'); if (!tb) return;
        tb.innerHTML = SV_SIEVES.map((s, i) => `<tr><td class="p-1.5 font-sans font-semibold">${s.label}</td><td class="p-1.5 text-right"><input id="sv-w-${i}" type="number" min="0" value="${s.def}" class="sv-inp w-16 text-right rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-xs" /></td><td id="sv-pr-${i}" class="p-1.5 text-right">—</td><td id="sv-cr-${i}" class="p-1.5 text-right">—</td><td id="sv-pp-${i}" class="p-1.5 text-right font-bold text-sky-600">—</td></tr>`).join('');
        tb.querySelectorAll('.sv-inp').forEach((inp) => inp.addEventListener('input', calcSieve));
        calcSieve();
      }
      function calcSieve() {
        const wts = SV_SIEVES.map((_, i) => Math.max(0, parseFloat(document.getElementById(`sv-w-${i}`)?.value) || 0));
        const total = wts.reduce((a, b) => a + b, 0) || 1;
        let cum = 0, fmSum = 0;
        const passing = [];
        wts.forEach((w, i) => {
          const pr = (w / total) * 100;
          cum += pr;
          const pp = Math.max(0, 100 - cum);
          if (i < 6) fmSum += cum;
          passing.push(pp);
          const ePr = document.getElementById(`sv-pr-${i}`); if (ePr) ePr.textContent = pr.toFixed(1);
          const eCr = document.getElementById(`sv-cr-${i}`); if (eCr) eCr.textContent = cum.toFixed(1);
          const ePp = document.getElementById(`sv-pp-${i}`); if (ePp) ePp.textContent = pp.toFixed(1);
        });
        const fm = fmSum / 100;
        // IS 383:2016 Table 9 limits for 4.75, 2.36, 1.18, 600µ, 300µ, 150µ
        const zoneLimits = {
          'Zone I':   [[90,100],[60,95],[30,70],[15,34],[5,20],[0,10]],
          'Zone II':  [[90,100],[75,100],[55,90],[35,59],[8,30],[0,10]],
          'Zone III': [[90,100],[85,100],[75,100],[60,79],[12,40],[0,10]],
          'Zone IV':  [[95,100],[95,100],[90,100],[80,100],[15,50],[0,15]],
        };
        let bestZone = 'Non-Conforming', bestScore = -1, bestNote = '';
        Object.entries(zoneLimits).forEach(([zn, lims]) => {
          let hits = 0;
          lims.forEach(([lo, hi], idx) => { if (passing[idx] >= lo && passing[idx] <= hi) hits++; });
          if (hits > bestScore) { bestScore = hits; bestZone = zn; bestNote = `${hits}/6 sieves`; }
        });
        const zone = `${bestZone} (${bestNote})`;
        if (document.getElementById('sv-fm')) document.getElementById('sv-fm').textContent = fm.toFixed(2);
        if (document.getElementById('sv-zone')) document.getElementById('sv-zone').textContent = zone;
        const svg = document.getElementById('sv-svg');
        if (svg) {
          const pts = passing.slice(0, 6).map((p, i) => `${30 + i * 48},${140 - p * 1.2}`).join(' ');
          const dots = passing.slice(0, 6).map((p, i) => `<circle cx="${30 + i * 48}" cy="${140 - p * 1.2}" r="3.5" fill="#0284c7"/>`).join('');
          const lbls = ['4.75', '2.36', '1.18', '600µ', '300µ', '150µ'].map((l, i) => `<text x="${30 + i * 48}" y="156" text-anchor="middle" font-size="9" fill="#475569">${l}</text>`).join('');
          svg.innerHTML = `<line x1="25" y1="20" x2="25" y2="140" stroke="#94a3b8"/><line x1="25" y1="140" x2="285" y2="140" stroke="#94a3b8"/><polyline points="${pts}" fill="none" stroke="#0284c7" stroke-width="2.5"/>${dots}${lbls}`;
        }
      }

      function calcAggTests() {
        const tests = [
          ['Flakiness Index', parseFloat(document.getElementById('ag-flak')?.value) || 0, 15, '<= 15%', '%'],
          ['Elongation Index', parseFloat(document.getElementById('ag-elon')?.value) || 0, 15, '<= 15%', '%'],
          ['Crushing Value (ACV)', parseFloat(document.getElementById('ag-acv')?.value) || 0, 30, '<= 30% (wearing)', '%'],
          ['10% Fines Value', parseFloat(document.getElementById('ag-tfv')?.value) || 0, 100, '>= 100 kN (wearing)', 'kN', true],
          ['Impact Value (AIV)', parseFloat(document.getElementById('ag-aiv')?.value) || 0, 30, '<= 30% (wearing)', '%'],
          ['Abrasion Value (LAV)', parseFloat(document.getElementById('ag-lav')?.value) || 0, 30, '<= 30% (wearing)', '%'],
        ];
        const el = document.getElementById('ag-results');
        if (el) el.innerHTML = tests.map(([name, val, lim, rule, unit, minCheck]) => {
          const ok = minCheck ? val >= lim : val <= lim;
          return `<div class="rounded-xl border ${ok ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30' : 'border-rose-300 bg-rose-50/70 dark:bg-rose-950/30'} p-3 flex items-center justify-between"><div><div class="font-bold">${name}</div><div class="text-[11px] text-slate-500">IS 383: ${rule}</div></div><div class="text-right"><div class="text-base font-extrabold">${val}${unit}</div><div class="text-[10px] font-bold ${ok ? 'text-emerald-600' : 'text-rose-600'}">${ok ? 'PASS' : 'FAIL'}</div></div></div>`;
        }).join('');
      }
      ['ag-flak','ag-elon','ag-acv','ag-tfv','ag-aiv','ag-lav'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcAggTests));

      function calcWorkability() {
        const s = parseFloat(document.getElementById('wk-slump')?.value) || 0;
        const cf = parseFloat(document.getElementById('wk-cf')?.value) || 0.9;
        const fl = parseFloat(document.getElementById('wk-flow')?.value) || 0;
        const sOut = s < 25 ? 'Very Low — Roads / Mass Concrete' : s <= 75 ? 'Low-Medium — Footings / Slabs' : s <= 125 ? 'Medium — Beams / Columns' : 'High — Pumped / Congested RCC';
        const cOut = cf < 0.80 ? 'Very Low Workability' : cf < 0.85 ? 'Low Workability' : cf < 0.92 ? 'Medium Workability' : 'High Workability';
        const fOut = fl < 30 ? 'Stiff / Low Flow' : fl <= 75 ? 'Normal Plastic Mix' : 'High Flow / Self-Compacting range';
        if (document.getElementById('wk-slump-out')) document.getElementById('wk-slump-out').textContent = sOut;
        if (document.getElementById('wk-cf-out')) document.getElementById('wk-cf-out').textContent = cOut;
        if (document.getElementById('wk-flow-out')) document.getElementById('wk-flow-out').textContent = fOut;
      }
      ['wk-slump','wk-cf','wk-flow'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcWorkability));

      function calcNDT() {
        const wc = Math.max(0.25, parseFloat(document.getElementById('nd-wc')?.value) || 0.45);
        const alpha = Math.max(0.1, Math.min(1.0, parseFloat(document.getElementById('nd-alpha')?.value) || 0.8));
        const fck = Math.max(10, parseFloat(document.getElementById('nd-fck')?.value) || 25);
        const age = document.getElementById('nd-age')?.value || '28';
        const q = parseFloat(document.getElementById('nd-q')?.value) || 34;
        const upv = parseFloat(document.getElementById('nd-upv')?.value) || 4.1;
        const gs = (0.657 * alpha) / (0.319 * alpha + wc);
        const gsFc = 240 * Math.pow(gs, 3);
        const ageFactor = { '3': 0.40, '7': 0.65, '14': 0.90, '28': 1.0, '90': 1.15 }[age] || 1.0;
        const rhQ = q > 40 ? 'Very Good Hard Layer' : q >= 30 ? 'Good Layer' : q >= 20 ? 'Fair' : 'Poor Concrete';
        const upvQ = upv > 4.5 ? 'Excellent' : upv >= 3.5 ? 'Good' : upv >= 3.0 ? 'Medium' : 'Doubtful';
        if (document.getElementById('nd-gs')) {
          document.getElementById('nd-gs').textContent = gs.toFixed(3);
          document.getElementById('nd-gs-fc').textContent = `S ≈ ${gsFc.toFixed(1)} MPa`;
          document.getElementById('nd-fcr').textContent = `${(0.7 * Math.sqrt(fck)).toFixed(2)} MPa`;
          document.getElementById('nd-cyl').textContent = `Cyl ≈ ${(0.8 * fck).toFixed(1)} MPa`;
          document.getElementById('nd-ec').textContent = `${Math.round(5000 * Math.sqrt(fck)).toLocaleString()} MPa`;
          document.getElementById('nd-age-fc').textContent = `${(fck * ageFactor).toFixed(1)} MPa`;
          document.getElementById('nd-rh').textContent = rhQ;
          document.getElementById('nd-upv-q').textContent = upvQ;
        }
      }
      ['nd-wc','nd-alpha','nd-fck','nd-age','nd-q','nd-upv'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcNDT));

      // ─── ESTIMATION & BOQ ────────────────────────────────────────────────
      function calcEstimation() {
        const L = Math.max(2, parseFloat(document.getElementById('es-l')?.value) || 6);
        const W = Math.max(2, parseFloat(document.getElementById('es-w')?.value) || 4);
        const H = Math.max(2, parseFloat(document.getElementById('es-h')?.value) || 3.2);
        const t = Math.max(0.1, parseFloat(document.getElementById('es-t')?.value) || 0.23);
        const fd = Math.max(0.5, parseFloat(document.getElementById('es-fd')?.value) || 1.0);
        const op = Math.max(0, parseFloat(document.getElementById('es-op')?.value) || 5.5);
        const sl = Math.max(0.1, parseFloat(document.getElementById('es-sl')?.value) || 0.125);
        const centerLen = 2 * ((L + t) + (W + t));
        const earthVol = centerLen * 0.9 * fd;
        const pccVol = centerLen * 0.9 * 0.15;
        const bwVol = Math.max(0, (centerLen * H - op) * t);
        const rccVol = (L + 2 * t) * (W + 2 * t) * sl;
        const plasterArea = Math.max(0, 2 * centerLen * H - 2 * op) + L * W;
        const floorArea = L * W;
        const items = [
          ['Earthwork in excavation in foundation', earthVol, 'm³', 260],
          ['PCC 1:4:8 in foundation bed', pccVol, 'm³', 5200],
          ['1st Class Brickwork in CM 1:6 (superstructure)', bwVol, 'm³', 6400],
          ['RCC M20 in roof slab (excl. steel)', rccVol, 'm³', 7800],
          ['Steel reinforcement Fe500 (~85 kg/m³ slab)', rccVol * 85, 'kg', 68],
          ['Cement Plastering 12mm (CM 1:4)', plasterArea, 'm²', 290],
          ['Vitrified Tile Flooring', floorArea, 'm²', 1050],
        ];
        let grand = 0;
        const rows = items.map(([desc, qty, unit, rate]) => {
          const amt = qty * rate; grand += amt;
          return `<tr><td class="p-2 font-sans">${desc}</td><td class="p-2 text-right">${qty.toFixed(2)}</td><td class="p-2 text-center font-sans">${unit}</td><td class="p-2 text-right">${rate.toLocaleString()}</td><td class="p-2 text-right font-bold">₹${Math.round(amt).toLocaleString()}</td></tr>`;
        }).join('');
        const tb = document.getElementById('es-boq-tbody');
        if (tb) tb.innerHTML = rows + `<tr class="bg-sky-50 dark:bg-sky-950/40 font-extrabold"><td colspan="4" class="p-2 text-right font-sans">Abstract Total (incl. est. slab steel, excl. MEP)</td><td class="p-2 text-right text-sky-700 dark:text-sky-300">₹${Math.round(grand).toLocaleString()}</td></tr>`;

        // Special structures
        const rL = parseFloat(document.getElementById('sp-rd-l')?.value) || 100;
        const rW = parseFloat(document.getElementById('sp-rd-w')?.value) || 7;
        const rD = parseFloat(document.getElementById('sp-rd-d')?.value) || 0.3;
        if (document.getElementById('sp-rd-out')) document.getElementById('sp-rd-out').textContent = `Vol: ${(rL * rW * rD).toFixed(1)} m³ | Surface: ${(rL * rW).toFixed(0)} m²`;

        const tL = parseFloat(document.getElementById('sp-tk-l')?.value) || 5;
        const tW = parseFloat(document.getElementById('sp-tk-w')?.value) || 3.5;
        const tD = parseFloat(document.getElementById('sp-tk-d')?.value) || 2.5;
        const tCap = tL * tW * tD * 1000;
        const tConc = (2 * (tL + tW) * tD * 0.2) + (tL * tW * 0.35);
        if (document.getElementById('sp-tk-out')) document.getElementById('sp-tk-out').textContent = `Cap: ${Math.round(tCap).toLocaleString()} L | RCC: ${tConc.toFixed(2)} m³`;

        const dL = parseFloat(document.getElementById('sp-dr-l')?.value) || 50;
        const dW = parseFloat(document.getElementById('sp-dr-w')?.value) || 0.45;
        const dD = parseFloat(document.getElementById('sp-dr-d')?.value) || 0.6;
        const dExc = dL * (dW + 0.46) * (dD + 0.15);
        const dBw = dL * (2 * dD * 0.23);
        if (document.getElementById('sp-dr-out')) document.getElementById('sp-dr-out').textContent = `Exc: ${dExc.toFixed(1)} m³ | Brick: ${dBw.toFixed(2)} m³`;

        const sU = Math.max(5, parseFloat(document.getElementById('sp-st-u')?.value) || 20);
        const sD = Math.max(1.2, parseFloat(document.getElementById('sp-st-d')?.value) || 1.6);
        const sR = Math.max(2, parseFloat(document.getElementById('sp-st-r')?.value) || 2.5);
        const volReq = sU * 0.12;
        const sB = Math.max(0.75, Math.ceil(Math.sqrt(volReq / (sD * sR)) * 10) / 10);
        const sL = Math.ceil(sB * sR * 10) / 10;
        if (document.getElementById('sp-st-out')) document.getElementById('sp-st-out').textContent = `Size: ${sL.toFixed(1)} × ${sB.toFixed(1)} × ${(sD + 0.3).toFixed(1)} m (incl. 0.3m FB, ${(volReq * 1000).toFixed(0)} L)`;
      }
      ['es-l','es-w','es-h','es-t','es-fd','es-op','es-sl','sp-rd-l','sp-rd-w','sp-rd-d','sp-tk-l','sp-tk-w','sp-tk-d','sp-dr-l','sp-dr-w','sp-dr-d','sp-st-u','sp-st-d','sp-st-r']
        .forEach((id) => document.getElementById(id)?.addEventListener('input', calcEstimation));

      // ─── RATE ANALYSIS & SPECIFICATIONS ──────────────────────────────────
      const RA_DATA = {
        earthwork: { mat: 0, lab: 225, unit: 'm³' },
        soling: { mat: 290, lab: 65, unit: 'm²' },
        dpc: { mat: 320, lab: 110, unit: 'm²' },
        pcc: { mat: 3650, lab: 820, unit: 'm³' },
        rcc: { mat: 5400, lab: 1350, unit: 'm³' },
        brickwork: { mat: 4550, lab: 980, unit: 'm³' },
        plaster: { mat: 145, lab: 105, unit: 'm²' },
        flooring: { mat: 720, lab: 190, unit: 'm²' },
      };
      function calcRateAnalysis() {
        const key = document.getElementById('ra-item')?.value || 'rcc';
        const mFac = (parseFloat(document.getElementById('ra-mfac')?.value) || 100) / 100;
        const lFac = (parseFloat(document.getElementById('ra-lfac')?.value) || 100) / 100;
        const d = RA_DATA[key] || RA_DATA.rcc;
        const mat = d.mat * mFac, lab = d.lab * lFac;
        const sub = mat + lab, water = sub * 0.015, cp = (sub + water) * 0.15, total = sub + water + cp;
        const tb = document.getElementById('ra-tbody');
        if (tb) tb.innerHTML = `
          <tr><td class="p-2 font-sans">Materials (base × ${Math.round(mFac * 100)}%)</td><td class="p-2 text-right">₹${mat.toFixed(0)}</td></tr>
          <tr><td class="p-2 font-sans">Labour &amp; T&amp;P (base × ${Math.round(lFac * 100)}%)</td><td class="p-2 text-right">₹${lab.toFixed(0)}</td></tr>
          <tr><td class="p-2 font-sans">Water Charges (1.5%)</td><td class="p-2 text-right">₹${water.toFixed(0)}</td></tr>
          <tr><td class="p-2 font-sans">Contractor Profit &amp; OH (15%)</td><td class="p-2 text-right">₹${cp.toFixed(0)}</td></tr>
          <tr class="bg-sky-50 dark:bg-sky-950/40 font-extrabold"><td class="p-2 font-sans">Final Rate per ${d.unit}</td><td class="p-2 text-right text-sky-700 dark:text-sky-300">₹${Math.round(total).toLocaleString()}</td></tr>`;
      }
      ['ra-item','ra-mfac','ra-lfac'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcRateAnalysis));

      const SPECS_LIST = [
        ['Material: First Class Brick', 'IS 1077 — Well-burnt, cherry red, uniform shape (190×90×90 mm modular), metallic ringing sound, water absorption ≤ 20%, min compressive strength 10.5 MPa.'],
        ['Material: Cement (OPC/PPC)', 'IS 269 / IS 1489 — Fresh, lump-free, fineness ≥ 225 m²/kg, initial setting ≥ 30 min, final setting ≤ 600 min, stored on raised dry platform.'],
        ['Material: Fine Aggregate (Sand)', 'IS 383 — Clean river/crushed sand, free from silt/clay (≤ 3%), Zone I–III, FM 2.2–3.2, well graded.'],
        ['Material: Coarse Aggregate', 'IS 383 — Hard, angular crushed stone (20 mm/10 mm nominal), ACV ≤ 30% (wearing), flakiness ≤ 15%, free from organic matter.'],
        ['Work: Plain Cement Concrete (PCC)', 'IS 456 — Batching by weight/box, machine mixing ≥ 2 min, poured in max 150 mm layers, compacted by vibrator, cured min 7–10 days.'],
        ['Work: Reinforced Cement Concrete (RCC)', 'IS 456 — Formwork watertight & oiled, verified rebar cover/laps/ties, controlled W/C ratio, mechanical compaction, wet curing min 7 days (10 days PPC).'],
        ['Work: First Class Brickwork', 'Bricks soaked min 4 hours, English/Flemish bond, frog facing upward, max 10 mm joints in CM 1:6/1:4, max 1.5 m height/day, cured 7 days.'],
        ['Work: Cement Plastering & Pointing', 'Surface raked & wetted, 12 mm (internal) / 15–20 mm (external) CM 1:4–1:6, finished smooth with wooden/steel float; pointing raked 15 mm deep.'],
        ['Work: White / Colour Wash & Distemper', 'Surface cleaned, loose flakes scraped; 2–3 coats lime wash (with gum/alum) or oil-bound distemper over approved primer with drying gap between coats.'],
        ['Work: Lime Punning, Painting & Varnishing', 'Lime punning: 2 mm smooth slaked lime putty coat. Painting: sand-papered, knotted, primed, 2 coats enamel/emulsion. Varnishing: timber filled & 2 coats varnish.'],
      ];
      function renderSpecs() {
        const q = (document.getElementById('sp-search')?.value || '').toLowerCase().trim();
        const el = document.getElementById('sp-cards'); if (!el) return;
        const filtered = SPECS_LIST.filter(([t, b]) => !q || t.toLowerCase().includes(q) || b.toLowerCase().includes(q));
        el.innerHTML = filtered.map(([t, b]) => `<div class="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-3.5"><div class="font-bold text-sky-700 dark:text-sky-400 mb-1">${t}</div><p class="text-slate-600 dark:text-slate-300 leading-relaxed">${b}</p></div>`).join('') || '<div class="text-slate-400">No matching specification found.</div>';
      }
      document.getElementById('sp-search')?.addEventListener('input', renderSpecs);

      // ─── STEEL DESIGN STUDIO (IS 800:2007) ───────────────────────────────
      const STEEL_SECTIONS = [
        { name: 'ISMB 150', wt: 14.9, area: 19.0, h: 150, b: 80, ixx: 726, zp: 110, rmin: 1.66, tw: 4.8 },
        { name: 'ISMB 200', wt: 25.4, area: 32.3, h: 200, b: 100, ixx: 2235, zp: 253, rmin: 2.15, tw: 5.7 },
        { name: 'ISMB 250', wt: 37.3, area: 47.6, h: 250, b: 125, ixx: 5131, zp: 465, rmin: 2.65, tw: 6.9 },
        { name: 'ISMB 300', wt: 44.2, area: 56.3, h: 300, b: 140, ixx: 8603, zp: 651, rmin: 2.84, tw: 7.5 },
        { name: 'ISMB 350', wt: 52.4, area: 66.7, h: 350, b: 140, ixx: 13630, zp: 889, rmin: 2.84, tw: 8.1 },
        { name: 'ISMB 400', wt: 61.6, area: 78.5, h: 400, b: 140, ixx: 20458, zp: 1176, rmin: 2.82, tw: 8.9 },
        { name: 'ISMB 450', wt: 72.4, area: 92.3, h: 450, b: 150, ixx: 30390, zp: 1533, rmin: 3.01, tw: 9.4 },
        { name: 'ISMB 500', wt: 86.9, area: 110.7, h: 500, b: 180, ixx: 45218, zp: 2074, rmin: 3.52, tw: 10.2 },
        { name: 'ISMC 150', wt: 16.4, area: 20.9, h: 150, b: 75, ixx: 779, zp: 120, rmin: 2.21, tw: 5.4 },
        { name: 'ISMC 200', wt: 22.1, area: 28.2, h: 200, b: 75, ixx: 1819, zp: 210, rmin: 2.23, tw: 6.1 },
        { name: 'ISMC 250', wt: 30.4, area: 38.7, h: 250, b: 80, ixx: 3816, zp: 350, rmin: 2.38, tw: 7.1 },
        { name: 'ISA 75×75×8', wt: 8.9, area: 11.4, h: 75, b: 75, ixx: 59, zp: 19, rmin: 1.45, tw: 8.0 },
        { name: 'ISA 100×100×10', wt: 14.9, area: 19.0, h: 100, b: 100, ixx: 177, zp: 43, rmin: 1.94, tw: 10.0 },
      ];
      function renderSteelMaterials() {
        const fy = parseFloat(document.getElementById('st-grade')?.value) || 250;
        const fu = { 250: 410, 300: 440, 350: 490, 410: 540 }[fy] || 410;
        const gc = document.getElementById('st-grade-cards');
        if (gc) gc.innerHTML = `
          <div class="rounded-xl bg-slate-100 dark:bg-slate-800 p-3"><div class="text-slate-500">Yield f<sub>y</sub> / Ult f<sub>u</sub></div><div class="text-base font-extrabold text-sky-600">${fy} / ${fu} MPa</div></div>
          <div class="rounded-xl bg-slate-100 dark:bg-slate-800 p-3"><div class="text-slate-500">WSM Bending (0.66f<sub>y</sub>)</div><div class="text-base font-extrabold">${(0.66 * fy).toFixed(0)} MPa</div></div>
          <div class="rounded-xl bg-slate-100 dark:bg-slate-800 p-3"><div class="text-slate-500">WSM Tension / Shear</div><div class="text-base font-extrabold">${(0.60 * fy).toFixed(0)} / ${(0.40 * fy).toFixed(0)} MPa</div></div>
          <div class="rounded-xl bg-slate-100 dark:bg-slate-800 p-3"><div class="text-slate-500">LSM γ<sub>m0</sub> / γ<sub>m1</sub> / γ<sub>mb</sub></div><div class="text-base font-extrabold text-emerald-600">1.10 / 1.25 / 1.25</div></div>`;
        const q = (document.getElementById('st-sec-search')?.value || '').toLowerCase().trim();
        const tb = document.getElementById('st-sec-tbody');
        if (tb) tb.innerHTML = STEEL_SECTIONS.filter((s) => !q || s.name.toLowerCase().includes(q))
          .map((s) => `<tr><td class="p-2 font-sans font-bold">${s.name}</td><td class="p-2 text-right">${s.wt}</td><td class="p-2 text-right">${s.area}</td><td class="p-2 text-right">${s.h}</td><td class="p-2 text-right">${s.b}</td><td class="p-2 text-right">${s.ixx}</td><td class="p-2 text-right text-sky-600 font-bold">${s.zp}</td><td class="p-2 text-right">${s.rmin}</td></tr>`).join('');
      }
      ['st-grade','st-sec-search'].forEach((id) => document.getElementById(id)?.addEventListener('input', renderSteelMaterials));

      function calcSteelConn() {
        const P = Math.max(10, parseFloat(document.getElementById('cn-p')?.value) || 180);
        const d = parseFloat(document.getElementById('cn-d')?.value) || 20;
        const bg = document.getElementById('cn-bg')?.value || '800';
        const ns = parseInt(document.getElementById('cn-ns')?.value || '1', 10);
        const t = Math.max(4, parseFloat(document.getElementById('cn-t')?.value) || 10);
        const ws = Math.max(3, parseFloat(document.getElementById('cn-ws')?.value) || 6);
        const anb = 0.78 * (Math.PI * d * d / 4);
        let vs = 0;
        if (bg === 'hsfg') {
          const f0 = 0.7 * 800 * anb;
          vs = (0.45 * ns * 1.0 * f0) / (1.25 * 1000);
        } else {
          const fub = parseFloat(bg) || 800;
          vs = (fub * ns * anb) / (Math.sqrt(3) * 1.25 * 1000);
        }
        const d0 = d + 2; // standard hole clearance
        const edgeDist = Math.max(1.5 * d0, parseFloat(document.getElementById('cn-e')?.value) || 1.7 * d0);
        const pitchVal = Math.max(2.5 * d, parseFloat(document.getElementById('cn-pitch')?.value) || 2.5 * d);
        const kbFub = bg === 'hsfg' ? 800 : (parseFloat(bg) || 800);
        const kb = Math.min(edgeDist / (3 * d0), pitchVal / (3 * d0) - 0.25, kbFub / 410, 1.0);
        const plateFy = parseFloat(document.getElementById('st-grade')?.value) || 250;
        const plateFu = { 250: 410, 300: 440, 350: 490, 410: 540 }[plateFy] || 410;
        const vb = (2.5 * Math.max(0.25, kb) * d * t * plateFu) / (1.25 * 1000);
        const bv = Math.min(vs, vb);
        const nBolt = Math.ceil(P / bv);
        const plateCap = (150 * t * 250) / (1.1 * 1000);
        const eff = Math.min(100, (nBolt * bv / plateCap) * 100);
        const fwd = 410 / (Math.sqrt(3) * 1.25);
        const lw = (P * 1000) / (0.7 * ws * fwd);
        if (document.getElementById('cn-vs')) {
          document.getElementById('cn-vs').textContent = `${vs.toFixed(1)} kN`;
          document.getElementById('cn-vb').textContent = `${vb.toFixed(1)} kN (kb=${kb.toFixed(2)})`;
          document.getElementById('cn-nbolt').textContent = `${nBolt} nos (BV=${bv.toFixed(1)})`;
          document.getElementById('cn-eff').textContent = `Est. Efficiency: ${eff.toFixed(0)}%`;
          document.getElementById('cn-lw').textContent = `${Math.ceil(lw)} mm`;
          document.getElementById('cn-fwd').textContent = `f_wd = ${fwd.toFixed(0)} MPa`;
        }
        // Eccentric bracket (2 vertical rows)
        const ep = Math.max(10, parseFloat(document.getElementById('ec-p')?.value) || 120);
        const ee = Math.max(10, parseFloat(document.getElementById('ec-e')?.value) || 200);
        const en = Math.max(4, Math.round((parseFloat(document.getElementById('ec-n')?.value) || 6) / 2) * 2);
        const pitch = Math.max(50, parseFloat(document.getElementById('ec-pitch')?.value) || 75);
        const rows = en / 2;
        const dx = 50; // half gauge = 50mm
        let sumR2 = 0, rMax = 0, maxY = 0;
        for (let i = 0; i < rows; i++) {
          const y = (i - (rows - 1) / 2) * pitch;
          const r2 = dx * dx + y * y;
          sumR2 += 2 * r2;
          if (Math.sqrt(r2) > rMax) { rMax = Math.sqrt(r2); maxY = Math.abs(y); }
        }
        const fv = ep / en;
        const fm = (ep * ee * rMax) / sumR2;
        const cosT = rMax > 0 ? dx / rMax : 0;
        const fr = Math.sqrt(fv * fv + fm * fm + 2 * fv * fm * cosT);
        if (document.getElementById('ec-fv')) {
          document.getElementById('ec-fv').textContent = `${fv.toFixed(1)} kN`;
          document.getElementById('ec-fm').textContent = `${fm.toFixed(1)} kN`;
          const el = document.getElementById('ec-fr');
          el.textContent = `${fr.toFixed(1)} kN ${fr <= bv ? 'PASS' : 'FAIL'}`;
          el.className = `text-base font-extrabold ${fr <= bv ? 'text-emerald-600' : 'text-rose-600'}`;
        }
      }
      ['cn-p','cn-d','cn-bg','cn-ns','cn-t','cn-ws','cn-e','cn-pitch','ec-p','ec-e','ec-n','ec-pitch','st-grade'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcSteelConn));

      function calcSteelTens() {
        const tu = Math.max(10, parseFloat(document.getElementById('tn-tu')?.value) || 220);
        const ag = Math.max(100, parseFloat(document.getElementById('tn-ag')?.value) || 1450);
        const an = Math.max(100, parseFloat(document.getElementById('tn-an')?.value) || 1230);
        const fy = parseFloat(document.getElementById('tn-fy')?.value) || 250;
        const fu = { 250: 410, 300: 440, 350: 490 }[fy] || 410;
        const avg = Math.max(200, parseFloat(document.getElementById('tn-avg')?.value) || 1200);
        const tdg = (ag * fy) / (1.10 * 1000);
        const tdn = (0.9 * an * fu) / (1.25 * 1000);
        const tdb = (avg * fy) / (Math.sqrt(3) * 1.10 * 1000) + (0.9 * (avg * 0.25) * fu) / (1.25 * 1000);
        const td = Math.min(tdg, tdn, tdb);
        if (document.getElementById('tn-tdg')) {
          document.getElementById('tn-tdg').textContent = `${tdg.toFixed(1)} kN`;
          document.getElementById('tn-tdn').textContent = `${tdn.toFixed(1)} kN`;
          document.getElementById('tn-tdb').textContent = `${tdb.toFixed(1)} kN`;
          const el = document.getElementById('tn-res');
          el.textContent = `${td.toFixed(1)} kN ${tu <= td ? 'PASS' : 'FAIL'}`;
          el.className = `text-base font-extrabold ${tu <= td ? 'text-emerald-600' : 'text-rose-600'}`;
        }
      }
      ['tn-tu','tn-ag','tn-an','tn-fy','tn-avg'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcSteelTens));

      function calcSteelComp() {
        const pu = Math.max(50, parseFloat(document.getElementById('cm-pu')?.value) || 950);
        const L = Math.max(1, parseFloat(document.getElementById('cm-l')?.value) || 4.0);
        const K = parseFloat(document.getElementById('cm-k')?.value) || 1.0;
        const A = Math.max(5, parseFloat(document.getElementById('cm-a')?.value) || 65) * 100;
        const r = Math.max(10, parseFloat(document.getElementById('cm-r')?.value) || 48);
        const alpha = parseFloat(document.getElementById('cm-cls')?.value) || 0.34;
        const klr = (K * L * 1000) / r;
        const fcc = (Math.PI * Math.PI * 2e5) / (klr * klr);
        const fy = parseFloat(document.getElementById('cm-fy')?.value) || 250;
        const lam = Math.sqrt(fy / fcc);
        const phi = 0.5 * (1 + alpha * (lam - 0.2) + lam * lam);
        const fcd = (fy / 1.10) / (phi + Math.sqrt(phi * phi - lam * lam));
        const pd = (A * fcd) / 1000;
        const vt = 0.025 * pu;
        const baseArea = (pu * 1000) / (0.45 * 25);
        const sideB = Math.ceil(Math.sqrt(baseArea) / 25) * 25;
        const w = (pu * 1000) / (sideB * sideB);
        const projA = Math.max(50, (sideB - 300) / 2), projB = Math.max(50, (sideB - 200) / 2);
        const ts = Math.max(12, Math.ceil(Math.sqrt(2.5 * w * Math.max(1, projA * projA - 0.3 * projB * projB) * 1.10 / fy)));
        if (document.getElementById('cm-klr')) {
          document.getElementById('cm-klr').textContent = klr.toFixed(1);
          document.getElementById('cm-fcc').textContent = `f_cc = ${fcc.toFixed(0)} MPa`;
          const el = document.getElementById('cm-pd');
          el.textContent = `${pd.toFixed(0)} kN ${pu <= pd ? 'PASS' : 'FAIL'}`;
          el.className = `text-base font-extrabold ${pu <= pd ? 'text-emerald-600' : 'text-rose-600'}`;
          document.getElementById('cm-fcd').textContent = `f_cd = ${fcd.toFixed(1)} MPa`;
          const fLace = vt / (2 * Math.sin(Math.PI / 4));
        const laceThk = Math.max(6, Math.ceil((250 / 40) / 2) * 2);
        const laceWid = Math.max(50, Math.ceil((fLace * 1000) / (laceThk * 120) / 5) * 5);
        document.getElementById('cm-lace').textContent = `${vt.toFixed(1)} kN (${laceWid}×${laceThk}mm flat)`;
          document.getElementById('cm-base').textContent = `${sideB}×${sideB} mm`;
          document.getElementById('cm-bthk').textContent = `Min Plate t_s = ${ts} mm`;
        }
      }
      ['cm-pu','cm-l','cm-k','cm-a','cm-r','cm-cls','cm-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcSteelComp));

      function calcSteelBeam() {
        const L = Math.max(1, parseFloat(document.getElementById('sb-l')?.value) || 6);
        const w = Math.max(1, parseFloat(document.getElementById('sb-w')?.value) || 35);
        const fy = parseFloat(document.getElementById('sb-fy')?.value) || 250;
        const mu = (w * L * L) / 8;
        const vu = (w * L) / 2;
        const zpReq = (mu * 1e6 * 1.10) / (fy * 1000); // cm³
        const pick = STEEL_SECTIONS.filter((s) => s.name.startsWith('ISMB')).find((s) => s.zp >= zpReq) || STEEL_SECTIONS[7];
        const wServ = w / 1.5;
        const defl = (5 * wServ * Math.pow(L * 1000, 4)) / (384 * 2e5 * pick.ixx * 1e4);
        const allow = (L * 1000) / 300;
        const vd = (pick.h * pick.tw * fy) / (Math.sqrt(3) * 1.10 * 1000);
        const latMode = document.getElementById('sb-lat')?.value || 'sup';
        const shEl = document.getElementById('sb-shear');
        if (shEl) {
          const lowSh = vu <= 0.6 * vd;
          shEl.textContent = `${lowSh ? 'Low Shear OK' : 'High Shear!'} (Vd=${vd.toFixed(0)} kN)`;
          shEl.className = `rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-2 text-xs font-bold ${lowSh ? 'text-emerald-600' : 'text-amber-600'}`;
        }
        if (document.getElementById('sb-mv')) {
          document.getElementById('sb-mv').textContent = `${mu.toFixed(1)} kNm / ${vu.toFixed(1)} kN`;
          document.getElementById('sb-zp').textContent = `${Math.ceil(zpReq)} cm³`;
          document.getElementById('sb-sec').textContent = pick.name;
          let ltbNote = '';
        if (latMode === 'unsup') {
          const iyyEst = pick.area * pick.rmin * pick.rmin * 1e4; // mm4
          const mcr = (Math.PI * Math.PI * 2e5 * iyyEst * (pick.h / 2)) / (Math.pow(L * 1000, 2) * 1e6); // kNm approx
          const lamLT = Math.sqrt((pick.zp * 1e3 * fy / 1e6) / Math.max(1, mcr));
          const phiLT = 0.5 * (1 + 0.21 * (lamLT - 0.2) + lamLT * lamLT);
          const chiLT = Math.min(1.0, 1 / (phiLT + Math.sqrt(Math.max(0.01, phiLT * phiLT - lamLT * lamLT))));
          const mdLTB = chiLT * (pick.zp * 1e3 * fy) / (1.10 * 1e6);
          ltbNote = ` • χLT=${chiLT.toFixed(2)}, Md=${mdLTB.toFixed(0)} kNm`;
        }
        document.getElementById('sb-sec-info').textContent = `Zp=${pick.zp} cm³ • ${pick.wt} kg/m${ltbNote}`;
          const el = document.getElementById('sb-defl');
          el.textContent = defl <= allow ? 'PASS' : 'FAIL';
          el.className = `text-base font-extrabold ${defl <= allow ? 'text-emerald-600' : 'text-rose-600'}`;
          document.getElementById('sb-defl-sub').textContent = `${defl.toFixed(1)} vs ${allow.toFixed(1)} mm`;
        }
      }
      ['sb-l','sb-w','sb-fy','sb-lat'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcSteelBeam));

      renderSteelMaterials(); calcSteelConn(); calcSteelTens(); calcSteelComp(); calcSteelBeam();

            function calcLSMBeam() {
        const b = Math.max(100, parseFloat(document.getElementById('lsm-b')?.value) || 250);
        const d = Math.max(150, parseFloat(document.getElementById('lsm-d')?.value) || 450);
        const dp = Math.max(25, parseFloat(document.getElementById('lsm-dp')?.value) || 40);
        const mu = Math.max(1, parseFloat(document.getElementById('lsm-mu')?.value) || 210);
        const fck = parseFloat(document.getElementById('lsm-fck')?.value) || 25;
        const fy = parseFloat(document.getElementById('lsm-fy')?.value) || 500;
        const xuMaxD = 700 / (1100 + 0.87 * fy);
        const muLim = (0.36 * xuMaxD * (1 - 0.42 * xuMaxD) * fck * b * d * d) / 1e6;
        let ast = 0, asc = 0, mu2 = 0, fsc = 0, mode = 'Singly Reinforced';
        if (mu <= muLim) {
          const term = 1 - (4.6 * mu * 1e6) / (fck * b * d * d);
          ast = ((0.5 * fck) / fy) * (1 - Math.sqrt(Math.max(0, term))) * b * d;
        } else {
          mode = 'Doubly Reinforced';
          const ast1 = (0.36 * fck * b * (xuMaxD * d)) / (0.87 * fy);
          mu2 = mu - muLim;
          const epsSc = 0.0035 * (1 - dp / (xuMaxD * d));
          fsc = Math.min(0.87 * fy, Math.max(200, epsSc * 2e5));
          asc = (mu2 * 1e6) / ((fsc - 0.45 * fck) * (d - dp));
          const ast2 = (asc * (fsc - 0.45 * fck)) / (0.87 * fy);
          ast = ast1 + ast2;
        }
        const n20t = Math.max(2, Math.ceil(ast / 314.16));
        const n16c = asc > 0 ? Math.max(2, Math.ceil(asc / 201.06)) : 0;
        if (document.getElementById('lsm-mulim')) {
          document.getElementById('lsm-mulim').textContent = `${muLim.toFixed(1)} kNm`;
          const mEl = document.getElementById('lsm-mode');
          mEl.textContent = mode;
          mEl.className = `text-[11px] font-bold ${mode === 'Singly Reinforced' ? 'text-emerald-600' : 'text-amber-600'}`;
          document.getElementById('lsm-ast').textContent = `${Math.round(ast)} mm²`;
          document.getElementById('lsm-ast-bars').textContent = `${n20t} – 20mm Ø`;
          document.getElementById('lsm-asc').textContent = asc > 0 ? `${Math.round(asc)} mm²` : '0 mm²';
          document.getElementById('lsm-asc-bars').textContent = n16c ? `${n16c} – 16mm Ø` : 'Not required';
          document.getElementById('lsm-mu2').textContent = `${mu2.toFixed(1)} kNm`;
          document.getElementById('lsm-fsc').textContent = asc > 0 ? `f_sc ≈ ${Math.round(fsc)} MPa` : 'Singly safe';
        }
      }
      ['lsm-b','lsm-d','lsm-dp','lsm-mu','lsm-fck','lsm-fy'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcLSMBeam));

      function calcShearDesign() {
        const vu = Math.max(1, parseFloat(document.getElementById('sh-vu')?.value) || 140);
        const b = Math.max(100, parseFloat(document.getElementById('sh-b')?.value) || 250);
        const d = Math.max(150, parseFloat(document.getElementById('sh-d')?.value) || 450);
        const pt = Math.max(0.15, Math.min(3.0, parseFloat(document.getElementById('sh-pt')?.value) || 0.85));
        const dia = parseFloat(document.getElementById('sh-dia')?.value) || 8;
        const fck = parseFloat(document.getElementById('sh-fck')?.value) || 25;
        const tv = (vu * 1000) / (b * d);
        const beta = (0.8 * fck) / (6.89 * pt);
        const tc = 0.85 * Math.sqrt(0.8 * fck) * ((Math.sqrt(1 + 5 * beta) - 1) / (6 * beta));
        const tcMax = { 20: 2.8, 25: 3.1, 30: 3.5 }[fck] || 3.1;
        const asv = 2 * (Math.PI * dia * dia / 4);
        const svMin = (0.87 * 415 * asv) / (0.4 * b);
        const vus = Math.max(0, vu - (tc * b * d) / 1000);
        let sv = svMin;
        if (vus > 0) sv = (0.87 * 415 * asv * d) / (vus * 1000);
        sv = Math.min(300, Math.floor(Math.min(sv, 0.75 * d) / 10) * 10);
        if (document.getElementById('sh-tv')) {
          document.getElementById('sh-tv').textContent = `${tv.toFixed(2)} MPa`;
          document.getElementById('sh-tc').textContent = `${tc.toFixed(2)} / ${tcMax.toFixed(1)} MPa`;
          document.getElementById('sh-vus').textContent = `${vus.toFixed(1)} kN`;
          const el = document.getElementById('sh-sv');
          if (tv > tcMax) { el.textContent = 'REDESIGN'; el.className = 'text-base font-extrabold text-rose-600'; }
          else { el.textContent = `${dia}mm @ ${Math.max(75, sv)} c/c`; el.className = 'text-base font-extrabold text-emerald-600'; }
          document.getElementById('sh-status').textContent = tv > tcMax ? 'τv > τc,max (Inc. b/d)' : (vus <= 0 ? 'Min. stirrups (Cl. 26.5.1.6)' : 'Design stirrups (Cl. 40.4)');
        }
      }
      ['sh-vu','sh-b','sh-d','sh-pt','sh-dia','sh-fck'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcShearDesign));

      calcLSMBeam(); calcShearDesign();
            // ─── IS 10262:2019 Step-by-Step Concrete Mix Design ──────────────────
      function calcDesignMix() {
        const fck = parseFloat(document.getElementById('dm-fck')?.value) || 25;
        const exp = document.getElementById('dm-exp')?.value || 'mod';
        const wcUser = Math.max(0.30, Math.min(0.60, parseFloat(document.getElementById('dm-wc')?.value) || 0.45));
        const slump = Math.max(50, parseFloat(document.getElementById('dm-slump')?.value) || 100);
        const admRed = Math.max(0, Math.min(30, parseFloat(document.getElementById('dm-adm')?.value) || 20));
        const zone = parseInt(document.getElementById('dm-zone')?.value || '2', 10);
        // Step 1: Target Mean Strength
        const S = fck <= 25 ? 4.0 : 5.0;
        const X = fck <= 25 ? 5.5 : 6.5;
        const fckDash = Math.max(fck + 1.65 * S, fck + X);
        // Step 2: w/c ratio vs exposure
        const wcLim = { mild: 0.55, mod: 0.50, sev: 0.45, vsev: 0.45 }[exp] || 0.50;
        const minCem = { mild: 300, mod: 300, sev: 320, vsev: 340 }[exp] || 300;
        const wc = Math.min(wcUser, wcLim);
        // Step 3: Water content (20mm nominal agg = 186 L at 50mm slump, +3% per 25mm)
        const baseW = 186 * (1 + ((slump - 50) / 25) * 0.03);
        const finalW = baseW * (1 - admRed / 100);
        // Step 4: Cement content
        const cemRaw = finalW / wc;
        const cem = Math.min(450, Math.max(minCem, Math.ceil(cemRaw)));
        const admMass = admRed > 0 ? cem * 0.01 : 0; // 1.0% by mass of cement
        // Step 5: Coarse Aggregate volume fraction (Table 5, 20mm agg, base at w/c=0.50)
        const baseCA = { 1: 0.60, 2: 0.62, 3: 0.64, 4: 0.66 }[zone] || 0.62;
        const caFrac = Math.min(0.70, Math.max(0.55, baseCA + ((0.50 - wc) / 0.05) * 0.01));
        const faFrac = 1 - caFrac;
        // Step 6: Absolute Volume (Sg: cement 3.15, CA 2.74, FA 2.65, adm 1.14, entrapped air 1%)
        const vConc = 1.0 - 0.01;
        const vCem = cem / (3.15 * 1000);
        const vWat = finalW / 1000;
        const vAdm = admMass / (1.14 * 1000);
        const vAgg = vConc - (vCem + vWat + vAdm);
        // Step 7: Final batch weights per 1 m³
        const mCA = vAgg * caFrac * 2.74 * 1000;
        const mFA = vAgg * faFrac * 2.65 * 1000;
        const ratioFA = mFA / cem, ratioCA = mCA / cem;

        const el = document.getElementById('dm-steps');
        if (el) el.innerHTML = [
          ['Step 1 — Target Mean Strength (Cl. 4.2)', `f'ck = max(${fck} + 1.65×${S}, ${fck} + ${X}) = <b>${fckDash.toFixed(1)} MPa</b>`],
          ['Step 2 — W/C Ratio Check (IS 456 Table 5)', `Adopted w/c = <b>${wc.toFixed(2)}</b> (Exposure max = ${wcLim.toFixed(2)})`],
          ['Step 3 — Water Content (Table 4, 20mm agg)', `At ${slump} mm slump = ${baseW.toFixed(1)} L → after ${admRed}% superplasticizer = <b>${finalW.toFixed(1)} L/m³</b>`],
          ['Step 4 — Cement Content', `C = ${finalW.toFixed(1)} / ${wc.toFixed(2)} = ${cemRaw.toFixed(0)} → adopted <b>${cem} kg/m³</b> (min ${minCem}, max 450)`],
          ['Step 5 — Aggregate Volume Fractions (Table 5)', `Zone ${zone}, w/c=${wc.toFixed(2)} → CA = <b>${caFrac.toFixed(3)}</b>, FA = <b>${faFrac.toFixed(3)}</b>`],
          ['Step 6 — Absolute Volume (1 m³ − 1% air)', `V_c=${vCem.toFixed(3)}, V_w=${vWat.toFixed(3)}, V_adm=${vAdm.toFixed(3)} → V_agg = <b>${vAgg.toFixed(3)} m³</b>`],
          ['Step 7 — Final Mix Quantities (per 1 m³)', `Cement: <b>${cem} kg</b> | Water: <b>${finalW.toFixed(0)} L</b> | Adm.: <b>${admMass.toFixed(1)} kg</b> | FA: <b>${Math.round(mFA)} kg</b> | CA: <b>${Math.round(mCA)} kg</b> <span class="text-sky-600 font-bold">(Ratio 1 : ${ratioFA.toFixed(2)} : ${ratioCA.toFixed(2)})</span>`],
        ].map(([t, b], i) => `<div class="rounded-lg p-2.5 ${i === 6 ? 'bg-sky-50 dark:bg-sky-950/40 border border-sky-300 dark:border-sky-800' : 'bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700'}"><span class="font-bold text-slate-800 dark:text-slate-100">${t}:</span> <span class="text-slate-600 dark:text-slate-300">${b}</span></div>`).join('');
      }
      ['dm-fck','dm-exp','dm-wc','dm-slump','dm-adm','dm-zone'].forEach((id) => document.getElementById(id)?.addEventListener('input', calcDesignMix));
      calcDesignMix();

      
      // ─── Mobile Hamburger Drawer ──────────────────────────────────────────
      const mobBtn = document.getElementById('mobile-menu-btn');
      const mobSide = document.getElementById('wb-sidebar');
      const mobBack = document.getElementById('mobile-backdrop');
      function setMobileDrawer(open) {
        if (!mobSide || !mobBack) return;
        mobSide.classList.toggle('-translate-x-full', !open);
        mobBack.classList.toggle('hidden', !open);
      }
      mobBtn?.addEventListener('click', () => setMobileDrawer(mobSide.classList.contains('-translate-x-full')));
      mobBack?.addEventListener('click', () => setMobileDrawer(false));
      document.querySelectorAll('.sidebar-btn').forEach((b) => b.addEventListener('click', () => setMobileDrawer(false)));

      // ─── Universal Save Tool Snapshot (localStorage for ALL calculators) ─
      const SNAP_KEY = 'beamlab_tool_snapshots_v1';
      function getSnapshots() { try { return JSON.parse(localStorage.getItem(SNAP_KEY) || '[]'); } catch { return []; } }
      function renderSnapshots() {
        const el = document.getElementById('tool-snapshots-list'); if (!el) return;
        const list = getSnapshots();
        if (!list.length) { el.innerHTML = 'No snapshots saved yet. Click <b>Save</b> on any calculator.'; return; }
        el.innerHTML = list.map((s, i) => `<div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"><div><b>${s.tool}</b> <span class="text-slate-400">· ${s.ts}</span></div><div class="flex gap-2"><button type="button" data-snap-load="${i}" class="text-sky-600 font-bold hover:underline">Load</button><button type="button" data-snap-del="${i}" class="text-rose-500 font-bold">×</button></div></div>`).join('');
        el.querySelectorAll('[data-snap-load]').forEach((b) => b.addEventListener('click', () => {
          const snap = getSnapshots()[parseInt(b.dataset.snapLoad, 10)];
          if (!snap) return;
          switchPanel(snap.panel);
          Object.entries(snap.vals || {}).forEach(([id, v]) => {
            const inp = document.getElementById(id);
            if (inp) { inp.value = v; inp.dispatchEvent(new Event('input', { bubbles: true })); }
          });
          showToast(`Loaded snapshot: ${snap.tool}`);
        }));
        el.querySelectorAll('[data-snap-del]').forEach((b) => b.addEventListener('click', () => {
          const arr = getSnapshots(); arr.splice(parseInt(b.dataset.snapDel, 10), 1);
          try { localStorage.setItem(SNAP_KEY, JSON.stringify(arr)); } catch {}
          renderSnapshots();
        }));
      }
      document.getElementById('global-save-btn')?.addEventListener('click', () => {
        const activePanel = Array.from(document.querySelectorAll('.dash-panel')).find((p) => !p.classList.contains('hidden'));
        if (!activePanel) return;
        const pName = activePanel.id.replace('panel-', '');
        const vals = {};
        activePanel.querySelectorAll('input[id], select[id]').forEach((el) => { if (el.type !== 'password') vals[el.id] = el.value; });
        const arr = getSnapshots();
        arr.unshift({ panel: pName, tool: pName.toUpperCase(), ts: new Date().toLocaleString(), vals });
        try { localStorage.setItem(SNAP_KEY, JSON.stringify(arr.slice(0, 30))); } catch {}
        renderSnapshots();
        showToast(`Saved ${pName.toUpperCase()} snapshot!`);
      });
      document.getElementById('clear-snapshots-btn')?.addEventListener('click', () => {
        try { localStorage.removeItem(SNAP_KEY); } catch {}
        renderSnapshots();
      });
      renderSnapshots();

      // ─── Universal CSV Export for visible table ──────────────────────────
      document.getElementById('global-csv-btn')?.addEventListener('click', () => {
        const activePanel = Array.from(document.querySelectorAll('.dash-panel')).find((p) => !p.classList.contains('hidden'));
        const tbl = activePanel ? Array.from(activePanel.querySelectorAll('table')).find((t) => t.offsetParent !== null) : null;
        if (!tbl) { showToast('No visible table on this tab to export.', 'info'); return; }
        const csv = Array.from(tbl.querySelectorAll('tr')).map((tr) =>
          Array.from(tr.querySelectorAll('th, td')).map((cell) => {
            const inp = cell.querySelector('input, select');
            const val = (inp ? inp.value : cell.innerText).replace(/"/g, '""').replace(/\s+/g, ' ').trim();
            return `"${val}"`;
          }).join(',')
        ).join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `beamlab-${activePanel.id.replace('panel-', '')}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
        showToast('CSV exported!');
      });

      // ─── Input Validation Visual Ring + Throttled Toast ──────────────────
      let _lastWarn = 0;
      document.addEventListener('input', (ev) => {
        const el = ev.target;
        if (!el || el.tagName !== 'INPUT' || el.type !== 'number' || !el.closest('.dash-panel')) return;
        const val = parseFloat(el.value);
        const min = el.min !== '' ? parseFloat(el.min) : null;
        const max = el.max !== '' ? parseFloat(el.max) : null;
        const bad = Number.isNaN(val) || (min !== null && val < min) || (max !== null && val > max);
        el.classList.toggle('ring-2', bad);
        el.classList.toggle('ring-rose-500', bad);
        if (bad && Date.now() - _lastWarn > 3000) {
          _lastWarn = Date.now();
          showToast(`Check value${min !== null ? ` (min ${min})` : ''}${max !== null ? ` (max ${max})` : ''}.`, 'error');
        }
      });

      // Initialize new modules
      calcWSM(); calcTBeam(); calcLd(); calcRectFooting(); calcContinuous();
      initSieveTable(); calcAggTests(); calcWorkability(); calcNDT();
      calcEstimation(); calcRateAnalysis(); renderSpecs();

            (async () => {
        if (window.INITIAL_TOOL && document.getElementById('panel-' + window.INITIAL_TOOL)) { /* will open in enterDashboard */ }
        if (await detectBackend()) {
          try {
            const mr = await fetch('/api/me');
            if (mr.ok) {
              const md = await mr.json();
              if (md.user) { enterDashboard(md.user); return; }
            }
          } catch {}
          return;
        }
        const saved = safeGet(SESSION_KEY, null);
        if (saved && getUsers()[saved]) enterDashboard(getUsers()[saved]);
      })();
    })();
