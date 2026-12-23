/* BeamLab Pro v37 — Interactive Pro Features Engine
 * 1. 2D Portal Frame, Truss & Multi-Span Beam Solver (Direct Stiffness Method) + FULL User Inputs
 * 2. Layered AutoCAD R12 .DXF Detailing Studio (Beam, Column, Footing) + FULL User Inputs
 * 3. Branded Lab Report PDF Generator + Editable Observation Table & Result
 * 4. University PYQ Bank & IS Code Smart Reference (1-Click Load into Live Tool)
 */
(function () {
  'use strict';

  const esc = (s) =>
    String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const num = (id, fb = 0) => {
    const el = document.getElementById(id);
    if (!el) return fb;
    const v = parseFloat(el.value);
    return Number.isFinite(v) ? v : fb;
  };

  const str = (id, fb = '') => {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() || fb : fb;
  };

  const notify = (msg) => {
    if (typeof window.showToast === 'function') {
      window.showToast(msg);
      return;
    }
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = msg;
      t.classList.remove('opacity-0', 'pointer-events-none');
      clearTimeout(notify._tm);
      notify._tm = setTimeout(() => t.classList.add('opacity-0', 'pointer-events-none'), 3000);
    }
  };

  /* =========================================================================
   * 1. DIRECT STIFFNESS METHOD (DSM) — 2D FRAME, TRUSS & CONTINUOUS BEAM
   * ========================================================================= */
  function solveLinear(A, b) {
    const n = b.length;
    const M = A.map((row, i) => row.slice().concat([b[i]]));
    for (let i = 0; i < n; i++) {
      let maxR = i;
      for (let r = i + 1; r < n; r++) {
        if (Math.abs(M[r][i]) > Math.abs(M[maxR][i])) maxR = r;
      }
      if (Math.abs(M[maxR][i]) < 1e-12) return null;
      if (maxR !== i) {
        const tmp = M[i];
        M[i] = M[maxR];
        M[maxR] = tmp;
      }
      const piv = M[i][i];
      for (let c = i; c <= n; c++) M[i][c] /= piv;
      for (let r = 0; r < n; r++) {
        if (r === i) continue;
        const f = M[r][i];
        if (f === 0) continue;
        for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c];
      }
    }
    return M.map((row) => row[n]);
  }

  function matVec(M, v) {
    return M.map((row) => row.reduce((s, val, j) => s + val * v[j], 0));
  }

  function matMul(A, B) {
    const r = A.length;
    const k = B.length;
    const c = B[0].length;
    const C = Array.from({ length: r }, () => new Array(c).fill(0));
    for (let i = 0; i < r; i++) {
      for (let p = 0; p < k; p++) {
        const a = A[i][p];
        if (a === 0) continue;
        for (let j = 0; j < c; j++) C[i][j] += a * B[p][j];
      }
    }
    return C;
  }

  function transpose(A) {
    return A[0].map((_, j) => A.map((row) => row[j]));
  }

  function solveDSM(model) {
    const isTruss = model.type === 'truss';
    const dofPerNode = isTruss ? 2 : 3;
    const nNodes = model.nodes.length;
    const nDof = nNodes * dofPerNode;
    const nodeIdx = {};
    model.nodes.forEach((nd, i) => { nodeIdx[nd.id] = i; });

    const K = Array.from({ length: nDof }, () => new Array(nDof).fill(0));
    const F = new Array(nDof).fill(0);

    (model.nodalLoads || []).forEach((ld) => {
      const idx = nodeIdx[ld.node];
      if (idx == null) return;
      const base = idx * dofPerNode;
      F[base] += ld.fx || 0;
      F[base + 1] += ld.fy || 0;
      if (!isTruss) F[base + 2] += ld.mz || 0;
    });

    const elemData = [];
    for (const m of model.members) {
      const i1 = nodeIdx[m.i];
      const i2 = nodeIdx[m.j];
      if (i1 == null || i2 == null) continue;
      const n1 = model.nodes[i1];
      const n2 = model.nodes[i2];
      const dx = n2.x - n1.x;
      const dy = n2.y - n1.y;
      const L = Math.hypot(dx, dy);
      if (L < 1e-9) continue;
      const c = dx / L;
      const s = dy / L;
      const E = m.E;
      const A = m.A;
      const I = m.I || 0;
      const w = m.w || 0;

      if (isTruss) {
        const ea = (E * A) / L;
        const kLocal = [
          [ea, 0, -ea, 0],
          [0, 0, 0, 0],
          [-ea, 0, ea, 0],
          [0, 0, 0, 0],
        ];
        const T = [
          [c, s, 0, 0],
          [-s, c, 0, 0],
          [0, 0, c, s],
          [0, 0, -s, c],
        ];
        const kGlob = matMul(matMul(transpose(T), kLocal), T);
        const map = [i1 * 2, i1 * 2 + 1, i2 * 2, i2 * 2 + 1];
        for (let r = 0; r < 4; r++) {
          for (let q = 0; q < 4; q++) K[map[r]][map[q]] += kGlob[r][q];
        }
        elemData.push({ m, L, c, s, T, kLocal, fFixedLocal: [0, 0, 0, 0], map });
      } else {
        const ea = (E * A) / L;
        const ei12 = (12 * E * I) / (L * L * L);
        const ei6 = (6 * E * I) / (L * L);
        const ei4 = (4 * E * I) / L;
        const ei2 = (2 * E * I) / L;
        const kLocal = [
          [ea, 0, 0, -ea, 0, 0],
          [0, ei12, ei6, 0, -ei12, ei6],
          [0, ei6, ei4, 0, -ei6, ei2],
          [-ea, 0, 0, ea, 0, 0],
          [0, -ei12, -ei6, 0, ei12, -ei6],
          [0, ei6, ei2, 0, -ei6, ei4],
        ];
        const T = [
          [c, s, 0, 0, 0, 0],
          [-s, c, 0, 0, 0, 0],
          [0, 0, 1, 0, 0, 0],
          [0, 0, 0, c, s, 0],
          [0, 0, 0, -s, c, 0],
          [0, 0, 0, 0, 0, 1],
        ];
        const Tt = transpose(T);
        const kGlob = matMul(matMul(Tt, kLocal), T);
        const fFixedLocal = [0, (-w * L) / 2, (-w * L * L) / 12, 0, (-w * L) / 2, (w * L * L) / 12];
        const fEqGlob = matVec(Tt, fFixedLocal.map((v) => -v));
        const map = [i1 * 3, i1 * 3 + 1, i1 * 3 + 2, i2 * 3, i2 * 3 + 1, i2 * 3 + 2];
        for (let r = 0; r < 6; r++) {
          F[map[r]] += fEqGlob[r];
          for (let q = 0; q < 6; q++) K[map[r]][map[q]] += kGlob[r][q];
        }
        elemData.push({ m, L, c, s, T, kLocal, fFixedLocal, map, w });
      }
    }

    const restrained = new Set();
    model.nodes.forEach((nd, i) => {
      const base = i * dofPerNode;
      if (nd.rx) restrained.add(base);
      if (nd.ry) restrained.add(base + 1);
      if (!isTruss && nd.rz) restrained.add(base + 2);
    });

    const free = [];
    for (let d = 0; d < nDof; d++) if (!restrained.has(d)) free.push(d);

    const Kff = free.map((r) => free.map((c) => K[r][c]));
    const Ff = free.map((r) => F[r]);
    const uf = free.length ? solveLinear(Kff, Ff) : [];
    if (!uf) {
      return { error: 'Structure is unstable or under-supported. Check dimensions and support restraints.' };
    }

    const u = new Array(nDof).fill(0);
    free.forEach((d, idx) => { u[d] = uf[idx]; });
    const Ku = matVec(K, u);
    const R = Ku.map((val, i) => val - F[i]);

    const memberResults = elemData.map((ed) => {
      const uGlob = ed.map.map((d) => u[d]);
      const uLocal = matVec(ed.T, uGlob);
      const fLocal = matVec(ed.kLocal, uLocal).map((val, idx) => val + ed.fFixedLocal[idx]);
      if (isTruss) {
        const axial = fLocal[2];
        return {
          id: ed.m.id, i: ed.m.i, j: ed.m.j, L: ed.L, axial,
          type: axial > 1e-4 ? 'Tension' : axial < -1e-4 ? 'Compression' : 'Zero',
        };
      }
      const mStart = fLocal[2], mEnd = fLocal[5], vStart = fLocal[1], w = ed.w || 0;
      let mMaxAbs = Math.max(Math.abs(mStart), Math.abs(mEnd));
      if (Math.abs(w) > 1e-9) {
        const xCrit = -vStart / w;
        if (xCrit > 0 && xCrit < ed.L) {
          const mCrit = -mStart + vStart * xCrit + 0.5 * w * xCrit * xCrit;
          if (Math.abs(mCrit) > mMaxAbs) mMaxAbs = Math.abs(mCrit);
        }
      }
      return {
        id: ed.m.id, i: ed.m.i, j: ed.m.j, L: ed.L,
        n1: fLocal[0], v1: fLocal[1], m1: fLocal[2],
        n2: fLocal[3], v2: fLocal[4], m2: fLocal[5],
        axial: -fLocal[0], mMaxAbs, w,
      };
    });

    let sumFx = 0, sumFy = 0, sumM = 0;
    model.nodes.forEach((nd, i) => {
      const base = i * dofPerNode;
      if (nd.rx) { sumFx += R[base]; sumM -= R[base] * nd.y; }
      if (nd.ry) { sumFy += R[base + 1]; sumM += R[base + 1] * nd.x; }
      if (!isTruss && nd.rz) sumM += R[base + 2];
    });
    (model.nodalLoads || []).forEach((ld) => {
      const nd = model.nodes[nodeIdx[ld.node]];
      if (!nd) return;
      sumFx += ld.fx || 0;
      sumFy += ld.fy || 0;
      sumM += (ld.fy || 0) * nd.x - (ld.fx || 0) * nd.y + (ld.mz || 0);
    });
    if (!isTruss) {
      elemData.forEach((ed) => {
        if (!ed.w) return;
        const n1 = model.nodes[nodeIdx[ed.m.i]];
        const n2 = model.nodes[nodeIdx[ed.m.j]];
        const W = ed.w * ed.L;
        const fx = -ed.s * W;
        const fy = ed.c * W;
        sumFx += fx;
        sumFy += fy;
        sumM += fy * ((n1.x + n2.x) / 2) - fx * ((n1.y + n2.y) / 2);
      });
    }

    return {
      isTruss, nDof, freeCount: free.length, restrainedCount: restrained.size,
      disp: model.nodes.map((nd, i) => ({
        node: nd.id, ux: u[i * dofPerNode], uy: u[i * dofPerNode + 1], rz: isTruss ? 0 : u[i * dofPerNode + 2],
      })),
      reactions: model.nodes.map((nd, i) => {
        const b = i * dofPerNode;
        if (!nd.rx && !nd.ry && (isTruss || !nd.rz)) return null;
        return { node: nd.id, rx: nd.rx ? R[b] : 0, ry: nd.ry ? R[b + 1] : 0, mz: !isTruss && nd.rz ? R[b + 2] : 0 };
      }).filter(Boolean),
      members: memberResults,
      eq: { sumFx, sumFy, sumM },
      ok: Math.abs(sumFx) < 0.05 && Math.abs(sumFy) < 0.05 && Math.abs(sumM) < 0.1,
    };
  }

  // Build live model directly from friendly user input fields
  function buildModelFromInputs(preset) {
    if (preset === 'portal_fixed' || preset === 'portal_pinned') {
      const L = Math.max(1, num('dsm-in-L', 6));
      const H = Math.max(1, num('dsm-in-H', 4));
      const w = Math.max(0, num('dsm-in-w', preset === 'portal_fixed' ? 25 : 20));
      const P = num('dsm-in-P', preset === 'portal_fixed' ? 30 : 20);
      const b = Math.max(150, num('dsm-in-b', 300)) / 1000;
      const D = Math.max(150, num('dsm-in-D', 450)) / 1000;
      const E = Math.max(1, num('dsm-in-E', 25000)) * 1000; // MPa -> kN/m2
      const A = b * D;
      const I = (b * Math.pow(D, 3)) / 12;
      const fixed = preset === 'portal_fixed';
      return {
        type: 'frame',
        nodes: [
          { id: 1, x: 0, y: 0, rx: true, ry: true, rz: fixed },
          { id: 2, x: 0, y: H, rx: false, ry: false, rz: false },
          { id: 3, x: L, y: H, rx: false, ry: false, rz: false },
          { id: 4, x: L, y: 0, rx: true, ry: true, rz: fixed },
        ],
        members: [
          { id: 1, i: 1, j: 2, E, A, I, w: 0 },
          { id: 2, i: 2, j: 3, E, A, I, w: -w },
          { id: 3, i: 3, j: 4, E, A, I, w: 0 },
        ],
        nodalLoads: P !== 0 ? [{ node: 2, fx: P, fy: 0, mz: 0 }] : [],
      };
    }

    if (preset === 'cont_beam') {
      const L1 = Math.max(1, num('dsm-in-L1', 5));
      const L2 = Math.max(1, num('dsm-in-L2', 4));
      const w1 = Math.max(0, num('dsm-in-w1', 24));
      const w2 = Math.max(0, num('dsm-in-w2', 18));
      const b = Math.max(150, num('dsm-in-b', 300)) / 1000;
      const D = Math.max(150, num('dsm-in-D', 500)) / 1000;
      const E = Math.max(1, num('dsm-in-E', 25000)) * 1000;
      const A = b * D;
      const I = (b * Math.pow(D, 3)) / 12;
      return {
        type: 'frame',
        nodes: [
          { id: 1, x: 0, y: 0, rx: true, ry: true, rz: false },
          { id: 2, x: L1, y: 0, rx: false, ry: true, rz: false },
          { id: 3, x: L1 + L2, y: 0, rx: false, ry: true, rz: false },
        ],
        members: [
          { id: 1, i: 1, j: 2, E, A, I, w: -w1 },
          { id: 2, i: 2, j: 3, E, A, I, w: -w2 },
        ],
        nodalLoads: [],
      };
    }

    // Trusses (Steel by default: E in GPa, A in mm²)
    const L = Math.max(2, num('dsm-in-L', preset === 'truss_pratt' ? 12 : preset === 'truss_warren' ? 9 : 8));
    const H = Math.max(0.8, num('dsm-in-H', preset === 'truss_pratt' ? 3 : 2.5));
    const P = Math.max(0, num('dsm-in-P', preset === 'truss_pratt' ? 40 : preset === 'truss_warren' ? 30 : 50));
    const A = Math.max(100, num('dsm-in-A', 1200)) / 1e6; // mm² -> m²
    const E = Math.max(1, num('dsm-in-E', 200)) * 1e6; // GPa -> kN/m²

    if (preset === 'truss_king') {
      return {
        type: 'truss',
        nodes: [
          { id: 1, x: 0, y: 0, rx: true, ry: true },
          { id: 2, x: L / 2, y: 0, rx: false, ry: false },
          { id: 3, x: L, y: 0, rx: false, ry: true },
          { id: 4, x: L / 2, y: H, rx: false, ry: false },
        ],
        members: [
          { id: 1, i: 1, j: 2, E, A }, { id: 2, i: 2, j: 3, E, A },
          { id: 3, i: 1, j: 4, E, A }, { id: 4, i: 3, j: 4, E, A },
          { id: 5, i: 2, j: 4, E, A },
        ],
        nodalLoads: [{ node: 4, fx: 0, fy: -P }],
      };
    }

    if (preset === 'truss_warren') {
      const bay = L / 3;
      return {
        type: 'truss',
        nodes: [
          { id: 1, x: 0, y: 0, rx: true, ry: true },
          { id: 2, x: bay, y: 0, rx: false, ry: false },
          { id: 3, x: 2 * bay, y: 0, rx: false, ry: false },
          { id: 4, x: L, y: 0, rx: false, ry: true },
          { id: 5, x: 0.5 * bay, y: H, rx: false, ry: false },
          { id: 6, x: 1.5 * bay, y: H, rx: false, ry: false },
          { id: 7, x: 2.5 * bay, y: H, rx: false, ry: false },
        ],
        members: [
          { id: 1, i: 1, j: 2, E, A }, { id: 2, i: 2, j: 3, E, A }, { id: 3, i: 3, j: 4, E, A },
          { id: 4, i: 5, j: 6, E, A }, { id: 5, i: 6, j: 7, E, A },
          { id: 6, i: 1, j: 5, E, A }, { id: 7, i: 5, j: 2, E, A }, { id: 8, i: 2, j: 6, E, A },
          { id: 9, i: 6, j: 3, E, A }, { id: 10, i: 3, j: 7, E, A }, { id: 11, i: 7, j: 4, E, A },
        ],
        nodalLoads: [{ node: 2, fx: 0, fy: -P }, { node: 3, fx: 0, fy: -P }],
      };
    }

    // Default: Pratt 4-Bay Truss
    const bay = L / 4;
    return {
      type: 'truss',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true },
        { id: 2, x: bay, y: 0, rx: false, ry: false },
        { id: 3, x: 2 * bay, y: 0, rx: false, ry: false },
        { id: 4, x: 3 * bay, y: 0, rx: false, ry: false },
        { id: 5, x: L, y: 0, rx: false, ry: true },
        { id: 6, x: bay, y: H, rx: false, ry: false },
        { id: 7, x: 2 * bay, y: H, rx: false, ry: false },
        { id: 8, x: 3 * bay, y: H, rx: false, ry: false },
      ],
      members: [
        { id: 1, i: 1, j: 2, E, A }, { id: 2, i: 2, j: 3, E, A }, { id: 3, i: 3, j: 4, E, A }, { id: 4, i: 4, j: 5, E, A },
        { id: 5, i: 6, j: 7, E, A }, { id: 6, i: 7, j: 8, E, A },
        { id: 7, i: 1, j: 6, E, A }, { id: 8, i: 2, j: 6, E, A }, { id: 9, i: 2, j: 7, E, A },
        { id: 10, i: 3, j: 7, E, A }, { id: 11, i: 4, j: 7, E, A }, { id: 12, i: 4, j: 8, E, A }, { id: 13, i: 5, j: 8, E, A },
      ],
      nodalLoads: [
        { node: 6, fx: 0, fy: -P },
        { node: 7, fx: 0, fy: -(P * 1.5) },
        { node: 8, fx: 0, fy: -P },
      ],
    };
  }

  function renderDSMInputForm(preset) {
    const box = document.getElementById('dsm-user-inputs');
    if (!box) return;
    const inp = (id, label, val, step = 'any') =>
      `<div><label class="block text-[11px] font-semibold text-slate-600 mb-1">${label}</label><input id="${id}" type="number" step="${step}" inputmode="decimal" value="${val}" class="dsm-field w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:border-slate-700" /></div>`;

    if (preset === 'portal_fixed' || preset === 'portal_pinned') {
      box.innerHTML = [
        inp('dsm-in-L', 'Bay Span L (m)', 6),
        inp('dsm-in-H', 'Column Height H (m)', 4),
        inp('dsm-in-w', 'Beam UDL w (kN/m)', preset === 'portal_fixed' ? 25 : 20),
        inp('dsm-in-P', 'Lateral Sway Load P (kN)', preset === 'portal_fixed' ? 30 : 20),
        inp('dsm-in-b', 'Section Width b (mm)', 300, '10'),
        inp('dsm-in-D', 'Section Depth D (mm)', 450, '10'),
        inp('dsm-in-E', 'Concrete E (MPa)', 25000, '100'),
      ].join('');
    } else if (preset === 'cont_beam') {
      box.innerHTML = [
        inp('dsm-in-L1', 'Span 1 L₁ (m)', 5),
        inp('dsm-in-L2', 'Span 2 L₂ (m)', 4),
        inp('dsm-in-w1', 'Span 1 UDL w₁ (kN/m)', 24),
        inp('dsm-in-w2', 'Span 2 UDL w₂ (kN/m)', 18),
        inp('dsm-in-b', 'Beam Width b (mm)', 300, '10'),
        inp('dsm-in-D', 'Beam Depth D (mm)', 500, '10'),
        inp('dsm-in-E', 'Concrete E (MPa)', 25000, '100'),
      ].join('');
    } else {
      const defL = preset === 'truss_pratt' ? 12 : preset === 'truss_warren' ? 9 : 8;
      const defH = preset === 'truss_pratt' ? 3 : 2.5;
      const defP = preset === 'truss_pratt' ? 40 : preset === 'truss_warren' ? 30 : 50;
      box.innerHTML = [
        inp('dsm-in-L', 'Total Span L (m)', defL),
        inp('dsm-in-H', 'Truss Rise H (m)', defH),
        inp('dsm-in-P', 'Joint Load P (kN)', defP),
        inp('dsm-in-A', 'Member Area A (mm²)', 1200, '50'),
        inp('dsm-in-E', 'Steel E (GPa)', 200, '1'),
      ].join('');
    }

    box.querySelectorAll('.dsm-field').forEach((el) => {
      el.addEventListener('input', () => runDSM(false, false));
    });
  }

  function renderDSMSvg(model, res, showDef) {
    const svg = document.getElementById('dsm-svg');
    if (!svg) return;
    const W = 720, H = 310, pad = 54;
    const xs = model.nodes.map((n) => n.x);
    const ys = model.nodes.map((n) => n.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
    const offX = (W - spanX * scale) / 2 - minX * scale;
    const offY = (H + spanY * scale) / 2 + minY * scale;
    const px = (x) => offX + x * scale;
    const py = (y) => offY - y * scale;

    let maxU = 0;
    if (res && !res.error) res.disp.forEach((d) => { maxU = Math.max(maxU, Math.hypot(d.ux, d.uy)); });
    const defScale = maxU > 1e-12 ? Math.min((Math.min(W, H) * 0.14) / maxU, 5000) : 0;

    let out = `<rect width="${W}" height="${H}" fill="#ffffff" rx="8"/>`;
    const nodeMap = {};
    model.nodes.forEach((n, i) => { nodeMap[n.id] = { n, d: res && !res.error ? res.disp[i] : { ux: 0, uy: 0 } }; });

    model.members.forEach((m, idx) => {
      const a = nodeMap[m.i].n, b = nodeMap[m.j].n;
      let stroke = '#1f2937', label = `M${m.id}`;
      if (res && !res.error && res.members[idx]) {
        const mr = res.members[idx];
        if (res.isTruss) {
          stroke = mr.type === 'Tension' ? '#047857' : mr.type === 'Compression' ? '#b91c1c' : '#64748b';
          label = `${mr.axial >= 0 ? '+' : ''}${mr.axial.toFixed(1)} kN`;
        } else {
          label = `M:${mr.mMaxAbs.toFixed(1)}`;
        }
      }
      out += `<line x1="${px(a.x).toFixed(1)}" y1="${py(a.y).toFixed(1)}" x2="${px(b.x).toFixed(1)}" y2="${py(b.y).toFixed(1)}" stroke="${stroke}" stroke-width="${res && res.isTruss ? 3 : 3.5}" stroke-linecap="round"/>`;
      const mx = (px(a.x) + px(b.x)) / 2, my = (py(a.y) + py(b.y)) / 2;
      out += `<rect x="${(mx - 28).toFixed(1)}" y="${(my - 9).toFixed(1)}" width="56" height="16" rx="3" fill="#fff" stroke="#cbd5e1" stroke-width="0.7"/>`;
      out += `<text x="${mx.toFixed(1)}" y="${(my + 3).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${stroke}">${esc(label)}</text>`;
    });

    if (showDef && res && !res.error && defScale > 0) {
      model.members.forEach((m) => {
        const a = nodeMap[m.i], b = nodeMap[m.j];
        out += `<line x1="${(px(a.n.x) + a.d.ux * defScale).toFixed(1)}" y1="${(py(a.n.y) - a.d.uy * defScale).toFixed(1)}" x2="${(px(b.n.x) + b.d.ux * defScale).toFixed(1)}" y2="${(py(b.n.y) - b.d.uy * defScale).toFixed(1)}" stroke="#b45309" stroke-width="2" stroke-dasharray="6,4"/>`;
      });
    }

    (model.nodalLoads || []).forEach((ld) => {
      const entry = nodeMap[ld.node];
      if (!entry) return;
      const x = px(entry.n.x), y = py(entry.n.y);
      if (ld.fy) {
        const dir = ld.fy < 0 ? 1 : -1;
        out += `<line x1="${x}" y1="${y - 36 * dir}" x2="${x}" y2="${y - 8 * dir}" stroke="#dc2626" stroke-width="2"/>`;
        out += `<polygon points="${x},${y - 4 * dir} ${x - 4},${y - 12 * dir} ${x + 4},${y - 12 * dir}" fill="#dc2626"/>`;
        out += `<text x="${x + 6}" y="${y - 26 * dir}" font-size="9" font-weight="700" fill="#dc2626">${Math.abs(ld.fy).toFixed(1)} kN</text>`;
      }
      if (ld.fx) {
        const dir = ld.fx > 0 ? 1 : -1;
        out += `<line x1="${x - 38 * dir}" y1="${y}" x2="${x - 10 * dir}" y2="${y}" stroke="#dc2626" stroke-width="2"/>`;
        out += `<polygon points="${x - 5 * dir},${y} ${x - 13 * dir},${y - 4} ${x - 13 * dir},${y + 4}" fill="#dc2626"/>`;
        out += `<text x="${x - 24 * dir}" y="${y - 8}" text-anchor="middle" font-size="9" font-weight="700" fill="#dc2626">${Math.abs(ld.fx).toFixed(1)} kN</text>`;
      }
    });

    model.nodes.forEach((n) => {
      const x = px(n.x), y = py(n.y);
      if (n.rx && n.ry && n.rz) out += `<rect x="${x - 12}" y="${y + 2}" width="24" height="8" fill="#334155" rx="1"/>`;
      else if (n.rx && n.ry) out += `<polygon points="${x},${y + 2} ${x - 9},${y + 15} ${x + 9},${y + 15}" fill="none" stroke="#334155" stroke-width="2"/>`;
      else if (n.ry) out += `<circle cx="${x}" cy="${y + 8}" r="6" fill="none" stroke="#334155" stroke-width="2"/>`;
      out += `<circle cx="${x}" cy="${y}" r="5" fill="#111827" stroke="#fff" stroke-width="1.5"/>`;
      out += `<text x="${x + 7}" y="${y - 7}" font-size="9" font-weight="700" fill="#334155">N${n.id}</text>`;
    });

    if (showDef && res && !res.error && defScale > 0) {
      out += `<text x="12" y="18" font-size="10" font-weight="700" fill="#b45309">Dashed = Deformed Shape (auto-scaled ×${Math.round(defScale)})</text>`;
    }
    if (res && res.isTruss) {
      out += `<text x="${W - 12}" y="18" text-anchor="end" font-size="10" font-weight="700" fill="#334155">Green = Tension · Red = Compression</text>`;
    }
    svg.innerHTML = out;
  }

  function runDSM(useJson = false, fromButton = false) {
    const preset = str('dsm-preset', 'portal_fixed');
    const rawEl = document.getElementById('dsm-json-input');
    const outEl = document.getElementById('dsm-results');
    const showDef = Boolean(document.getElementById('dsm-show-def')?.checked);
    if (!outEl) return;

    let model;
    if (useJson && rawEl) {
      try {
        model = JSON.parse(rawEl.value);
      } catch (e) {
        outEl.innerHTML = `<div class="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">Invalid JSON: ${esc(e.message)}</div>`;
        return;
      }
    } else {
      model = buildModelFromInputs(preset);
      if (rawEl) rawEl.value = JSON.stringify(model, null, 2);
    }

    const res = solveDSM(model);
    renderDSMSvg(model, res, showDef);

    if (res.error) {
      outEl.innerHTML = `<div class="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">${esc(res.error)}</div>`;
      return;
    }

    const maxDispMm = Math.max(...res.disp.map((d) => Math.hypot(d.ux, d.uy) * 1000));
    const maxReact = Math.max(...res.reactions.map((r) => Math.hypot(r.rx, r.ry)));
    const reactRows = res.reactions.map((r) => `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">Node ${r.node}</td><td class="py-1.5 px-2 text-right font-mono">${r.rx.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${r.ry.toFixed(2)}</td>${res.isTruss ? '' : `<td class="py-1.5 px-2 text-right font-mono">${r.mz.toFixed(2)}</td>`}</tr>`).join('');
    const dispRows = res.disp.map((d) => `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">N${d.node}</td><td class="py-1.5 px-2 text-right font-mono">${(d.ux * 1000).toFixed(3)}</td><td class="py-1.5 px-2 text-right font-mono">${(d.uy * 1000).toFixed(3)}</td>${res.isTruss ? '' : `<td class="py-1.5 px-2 text-right font-mono">${(d.rz * 1000).toFixed(3)}</td>`}</tr>`).join('');
    const memRows = res.isTruss
      ? res.members.map((m) => `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">M${m.id} (${m.i}-${m.j})</td><td class="py-1.5 px-2 text-right font-mono">${m.L.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono font-bold ${m.type === 'Tension' ? 'text-emerald-700' : m.type === 'Compression' ? 'text-rose-700' : 'text-slate-500'}">${m.axial.toFixed(2)}</td><td class="py-1.5 px-2 text-center text-[11px] font-semibold">${m.type}</td></tr>`).join('')
      : res.members.map((m) => `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">M${m.id} (${m.i}-${m.j})</td><td class="py-1.5 px-2 text-right font-mono">${m.L.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.axial.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.v1.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.m1.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.m2.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono font-bold">${m.mMaxAbs.toFixed(2)}</td></tr>`).join('');

    outEl.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div class="p-3 rounded-lg bg-slate-50 border border-slate-200"><div class="text-[11px] text-slate-500 uppercase font-semibold">DOFs Solved</div><div class="text-lg font-extrabold text-slate-900">${res.freeCount} <span class="text-xs font-normal text-slate-500">/ ${res.nDof}</span></div></div>
        <div class="p-3 rounded-lg bg-slate-50 border border-slate-200"><div class="text-[11px] text-slate-500 uppercase font-semibold">Max Displacement</div><div class="text-lg font-extrabold text-slate-900">${maxDispMm.toFixed(2)} <span class="text-xs font-normal">mm</span></div></div>
        <div class="p-3 rounded-lg bg-slate-50 border border-slate-200"><div class="text-[11px] text-slate-500 uppercase font-semibold">Max Reaction</div><div class="text-lg font-extrabold text-slate-900">${maxReact.toFixed(1)} <span class="text-xs font-normal">kN</span></div></div>
        <div class="p-3 rounded-lg ${res.ok ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'} border"><div class="text-[11px] ${res.ok ? 'text-emerald-700' : 'text-amber-700'} uppercase font-semibold">Equilibrium Check</div><div class="text-sm font-extrabold ${res.ok ? 'text-emerald-800' : 'text-amber-800'}">${res.ok ? '✓ PASSED (ΣF=0, ΣM=0)' : 'Check Totals'}</div><div class="text-[10px] font-mono text-slate-600">ΣFx=${res.eq.sumFx.toFixed(2)}, ΣFy=${res.eq.sumFy.toFixed(2)}</div></div>
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div class="border border-slate-200 rounded-lg overflow-x-auto"><div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">Support Reactions (kN${res.isTruss ? '' : ', kNm'})</div><table class="w-full text-xs"><thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Support</th><th class="py-1.5 px-2 text-right">Rx</th><th class="py-1.5 px-2 text-right">Ry</th>${res.isTruss ? '' : '<th class="py-1.5 px-2 text-right">Mz</th>'}</tr></thead><tbody>${reactRows}</tbody></table></div>
        <div class="border border-slate-200 rounded-lg overflow-x-auto"><div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">Nodal Displacements (mm${res.isTruss ? '' : ', mrad'})</div><table class="w-full text-xs"><thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Node</th><th class="py-1.5 px-2 text-right">uₓ</th><th class="py-1.5 px-2 text-right">uᵧ</th>${res.isTruss ? '' : '<th class="py-1.5 px-2 text-right">θz</th>'}</tr></thead><tbody>${dispRows}</tbody></table></div>
      </div>
      <div class="border border-slate-200 rounded-lg overflow-x-auto mb-3"><div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">${res.isTruss ? 'Truss Member Axial Forces (kN)' : 'Frame / Beam Member End Forces (kN, kNm)'}</div><table class="w-full text-xs">${res.isTruss ? '<thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Member</th><th class="py-1.5 px-2 text-right">L (m)</th><th class="py-1.5 px-2 text-right">Axial (kN)</th><th class="py-1.5 px-2 text-center">State</th></tr></thead>' : '<thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Member</th><th class="py-1.5 px-2 text-right">L (m)</th><th class="py-1.5 px-2 text-right">Axial</th><th class="py-1.5 px-2 text-right">V₁</th><th class="py-1.5 px-2 text-right">M₁</th><th class="py-1.5 px-2 text-right">M₂</th><th class="py-1.5 px-2 text-right">|M|max</th></tr></thead>'}<tbody>${memRows}</tbody></table></div>
      <details class="border border-slate-200 rounded-lg bg-slate-50 p-3 text-xs text-slate-700"><summary class="font-bold cursor-pointer text-slate-900">Step-by-Step Direct Stiffness Method (DSM) Summary</summary><ol class="list-decimal pl-5 mt-2 space-y-1"><li><strong>DOFs:</strong> ${model.nodes.length} nodes × ${res.isTruss ? 2 : 3} = ${res.nDof} (${res.restrainedCount} restrained, ${res.freeCount} free).</li><li><strong>Assembly:</strong> Transformed local stiffness <code>[k] = [T]ᵀ [k'] [T]</code> into global <code>[K]</code>.</li><li><strong>Solution:</strong> Solved <code>[K_ff]{u_f} = {F_f}</code> via Gaussian elimination with partial pivoting.</li><li><strong>Equilibrium Check:</strong> <code>ΣFx = ${res.eq.sumFx.toFixed(4)} kN, ΣFy = ${res.eq.sumFy.toFixed(4)} kN, ΣM = ${res.eq.sumM.toFixed(4)} kNm</code>.</li></ol></details>`;

    if (fromButton) {
      const btn = document.getElementById('dsm-solve-btn');
      if (btn) {
        btn.textContent = '✓ Solved';
        btn.classList.replace('bg-slate-900', 'bg-emerald-700');
        setTimeout(() => {
          btn.textContent = 'Solve DSM';
          btn.classList.replace('bg-emerald-700', 'bg-slate-900');
        }, 1200);
      }
      notify(`DSM Solved ✓ (${res.freeCount} DOFs, max disp ${maxDispMm.toFixed(2)} mm)`);
    }
  }

  /* =========================================================================
   * 2. LAYERED AUTOCAD R12 .DXF DETAILING EXPORTER + EDITABLE USER INPUTS
   * ========================================================================= */
  class DXFBuilder {
    constructor() { this.ent = []; }
    line(x1, y1, x2, y2, layer = 'CONCRETE') { this.ent.push('0', 'LINE', '8', layer, '10', x1.toFixed(2), '20', y1.toFixed(2), '30', '0', '11', x2.toFixed(2), '21', y2.toFixed(2), '31', '0'); }
    rect(x, y, w, h, layer = 'CONCRETE') { this.line(x, y, x + w, y, layer); this.line(x + w, y, x + w, y + h, layer); this.line(x + w, y + h, x, y + h, layer); this.line(x, y + h, x, y, layer); }
    circle(cx, cy, r, layer = 'REBAR_MAIN') { this.ent.push('0', 'CIRCLE', '8', layer, '10', cx.toFixed(2), '20', cy.toFixed(2), '30', '0', '40', r.toFixed(2)); }
    text(x, y, h, val, layer = 'TEXT') { this.ent.push('0', 'TEXT', '8', layer, '10', x.toFixed(2), '20', y.toFixed(2), '30', '0', '40', h.toFixed(2), '1', String(val)); }
    dimH(x1, x2, y, label, h = 45) { this.line(x1, y, x2, y, 'DIMENSIONS'); this.line(x1, y - 20, x1, y + 20, 'DIMENSIONS'); this.line(x2, y - 20, x2, y + 20, 'DIMENSIONS'); this.text((x1 + x2) / 2 - label.length * h * 0.25, y + 14, h, label, 'DIMENSIONS'); }
    dimV(x, y1, y2, label, h = 45) { this.line(x, y1, x, y2, 'DIMENSIONS'); this.line(x - 20, y1, x + 20, y1, 'DIMENSIONS'); this.line(x - 20, y2, x + 20, y2, 'DIMENSIONS'); this.text(x + 14, (y1 + y2) / 2 - h * 0.4, h, label, 'DIMENSIONS'); }
    build() {
      const layers = [['CONCRETE', 7], ['REBAR_MAIN', 1], ['STIRRUPS', 3], ['DIMENSIONS', 4], ['TEXT', 2], ['CENTER', 6]];
      const header = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC'];
      const tables = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length)];
      layers.forEach(([name, color]) => tables.push('0', 'LAYER', '2', name, '70', '0', '62', String(color), '6', 'CONTINUOUS'));
      tables.push('0', 'ENDTAB', '0', 'ENDSEC');
      return [...header, ...tables, '0', 'SECTION', '2', 'ENTITIES', ...this.ent, '0', 'ENDSEC', '0', 'EOF'].join('\n');
    }
  }

  let curDxfType = 'beam';

  function renderDXFInputForm(type) {
    const box = document.getElementById('dxf-user-inputs');
    if (!box) return;
    const inp = (id, label, val, step = '1') =>
      `<div><label class="block text-[11px] font-semibold text-slate-600 mb-1">${label}</label><input id="${id}" type="number" step="${step}" inputmode="decimal" value="${val}" class="dxf-field w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900" /></div>`;

    if (type === 'beam') {
      const r = window.lastResults;
      box.innerHTML = [
        inp('dxf-b-L', 'Span L (mm)', r && r.span ? Math.round(r.span * 1000) : Math.round(num('beam-span', 6) * 1000), '100'),
        inp('dxf-b-b', 'Width b (mm)', r && r.widthMm ? Math.round(r.widthMm) : Math.round(num('beam-width', 300)), '10'),
        inp('dxf-b-D', 'Depth D (mm)', r && r.depthMm ? Math.round(r.depthMm) : Math.round(num('beam-depth', 600)), '10'),
        inp('dxf-b-nbot', 'Bottom Bars (Nos.)', r && r.barCount ? Math.max(2, Math.round(r.barCount)) : 4, '1'),
        inp('dxf-b-dbot', 'Bottom Bar Ø (mm)', r && r.barDia ? Math.round(r.barDia) : Math.round(num('beam-bar-dia', 20)), '2'),
        inp('dxf-b-sp', 'Stirrup Spacing (mm)', r && r.spacingMm ? Math.round(r.spacingMm) : 150, '10'),
      ].join('');
    } else if (type === 'column') {
      const shape = str('col-shape', 'rect');
      box.innerHTML = [
        `<div><label class="block text-[11px] font-semibold text-slate-600 mb-1">Shape</label><select id="dxf-c-shape" class="dxf-field w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900"><option value="rect" ${shape === 'rect' ? 'selected' : ''}>Rectangular</option><option value="circ" ${shape === 'circ' ? 'selected' : ''}>Circular (min 6)</option></select></div>`,
        inp('dxf-c-b', 'Width / Dia b (mm)', Math.round(num('col-b', 300)), '10'),
        inp('dxf-c-d', 'Depth D (mm)', Math.round(num('col-d', 450)), '10'),
        inp('dxf-c-n', 'Main Bars (Nos.)', shape === 'circ' ? 6 : 6, '1'),
        inp('dxf-c-dia', 'Bar Ø (mm)', Math.round(num('col-dia', 16)), '2'),
        inp('dxf-c-sp', 'Tie Spacing (mm)', 250, '10'),
      ].join('');
    } else {
      const sideTxt = document.getElementById('ft-side')?.textContent || '2.0';
      const sm = sideTxt.match(/([\d.]+)/);
      box.innerHTML = [
        inp('dxf-f-B', 'Footing Size B (mm)', Math.round((sm ? parseFloat(sm[1]) : 2.0) * 1000), '50'),
        inp('dxf-f-col', 'Column Size (mm)', Math.round(num('ft-col', 350)), '10'),
        inp('dxf-f-D', 'Footing Depth D (mm)', Math.round(num('ft-depth', 450)), '10'),
        inp('dxf-f-sp', 'Mesh Bar Spacing (mm)', 150, '10'),
      ].join('');
    }

    box.querySelectorAll('.dxf-field').forEach((el) => {
      el.addEventListener('input', () => renderDXFPreview(curDxfType));
      el.addEventListener('change', () => renderDXFPreview(curDxfType));
    });
  }

  function getDXFSpec(type) {
    if (type === 'beam') {
      return {
        title: str('project-title', 'RCC Beam'),
        L: Math.max(1000, num('dxf-b-L', 6000)),
        b: Math.max(150, num('dxf-b-b', 300)),
        D: Math.max(200, num('dxf-b-D', 600)),
        nBot: Math.max(2, Math.round(num('dxf-b-nbot', 4))),
        diaBot: Math.max(8, num('dxf-b-dbot', 20)),
        nTop: 2, diaTop: 12, stDia: 8,
        stSp: Math.max(75, num('dxf-b-sp', 150)),
        cover: 35,
      };
    }
    if (type === 'column') {
      const shape = str('dxf-c-shape', 'rect');
      return {
        shape,
        b: Math.max(200, num('dxf-c-b', 300)),
        d: Math.max(200, num('dxf-c-d', 450)),
        nBars: Math.max(shape === 'circ' ? 6 : 4, Math.round(num('dxf-c-n', 6))),
        dia: Math.max(12, num('dxf-c-dia', 16)),
        tiesTxt: `8mm @ ${Math.max(75, Math.round(num('dxf-c-sp', 250)))} mm`,
        cover: 40,
      };
    }
    const sp = Math.max(75, Math.round(num('dxf-f-sp', 150)));
    return {
      B: Math.max(800, num('dxf-f-B', 2000)),
      col: Math.max(200, num('dxf-f-col', 350)),
      D: Math.max(250, num('dxf-f-D', 450)),
      steelTxt: `12mm @ ${sp} mm c/c`,
      sp, cover: 50,
    };
  }

  function buildBeamDXF(s) {
    const dxf = new DXFBuilder();
    dxf.rect(0, 0, s.L, s.D, 'CONCRETE');
    dxf.line(s.cover, s.cover, s.L - s.cover, s.cover, 'REBAR_MAIN');
    dxf.line(s.cover, s.D - s.cover, s.L - s.cover, s.D - s.cover, 'REBAR_MAIN');
    for (let x = s.cover + 60; x <= s.L - s.cover - 40; x += Math.max(80, s.stSp)) dxf.line(x, s.cover, x, s.D - s.cover, 'STIRRUPS');
    dxf.dimH(0, s.L, -220, `L=${s.L}mm`, 75);
    dxf.dimV(-160, 0, s.D, `D=${s.D}`, 65);
    dxf.text(0, s.D + 140, 80, `${s.title} — ${s.b}x${s.D}mm (${s.nBot}-${s.diaBot}# bot, ${s.stDia}#@${s.stSp})`, 'TEXT');
    const sx = s.L + 500;
    dxf.rect(sx, 0, s.b, s.D, 'CONCRETE');
    dxf.rect(sx + s.cover, s.cover, s.b - 2 * s.cover, s.D - 2 * s.cover, 'STIRRUPS');
    for (let i = 0; i < s.nBot; i++) {
      const bx = s.nBot === 1 ? sx + s.b / 2 : sx + s.cover + s.diaBot / 2 + 8 + ((s.b - 2 * s.cover - s.diaBot - 16) * i) / (s.nBot - 1);
      dxf.circle(bx, s.cover + s.diaBot / 2 + 8, s.diaBot / 2, 'REBAR_MAIN');
    }
    dxf.dimH(sx, sx + s.b, -130, `b=${s.b}`, 55);
    dxf.text(sx - 10, s.D + 95, 65, 'SECTION A-A', 'TEXT');
    return dxf.build();
  }

  function buildColumnDXF(s) {
    const dxf = new DXFBuilder();
    if (s.shape === 'circ') {
      const R = s.b / 2;
      dxf.circle(R, R, R, 'CONCRETE');
      dxf.circle(R, R, R - s.cover, 'STIRRUPS');
      const rb = R - s.cover - s.dia / 2 - 8;
      for (let i = 0; i < s.nBars; i++) {
        const a = (2 * Math.PI * i) / s.nBars;
        dxf.circle(R + rb * Math.cos(a), R + rb * Math.sin(a), s.dia / 2, 'REBAR_MAIN');
      }
      dxf.dimH(0, s.b, -90, `DIA=${s.b}mm`, 36);
      dxf.text(0, s.b + 80, 36, `CIRCULAR COL: ${s.nBars}-${s.dia}# | ${s.tiesTxt}`, 'TEXT');
    } else {
      dxf.rect(0, 0, s.b, s.d, 'CONCRETE');
      dxf.rect(s.cover, s.cover, s.b - 2 * s.cover, s.d - 2 * s.cover, 'STIRRUPS');
      const off = s.cover + s.dia / 2 + 8;
      const pts = [[off, off], [s.b - off, off], [s.b - off, s.d - off], [off, s.d - off]];
      let rem = s.nBars - 4;
      const perSide = Math.ceil(rem / 2);
      for (let i = 1; i <= perSide && rem > 0; i++) {
        const yy = off + ((s.d - 2 * off) * i) / (perSide + 1);
        pts.push([off, yy]); rem--;
        if (rem > 0) { pts.push([s.b - off, yy]); rem--; }
      }
      pts.forEach(([x, y]) => dxf.circle(x, y, s.dia / 2, 'REBAR_MAIN'));
      dxf.dimH(0, s.b, -80, `b=${s.b}`, 32);
      dxf.dimV(s.b + 45, 0, s.d, `D=${s.d}`, 32);
      dxf.text(0, s.d + 80, 34, `RCC COL ${s.b}x${s.d}: ${s.nBars}-${s.dia}# | ${s.tiesTxt}`, 'TEXT');
    }
    return dxf.build();
  }

  function buildFootingDXF(s) {
    const dxf = new DXFBuilder();
    dxf.rect(0, 0, s.B, s.B, 'CONCRETE');
    const c0 = (s.B - s.col) / 2;
    dxf.rect(c0, c0, s.col, s.col, 'CONCRETE');
    for (let x = s.cover; x <= s.B - s.cover; x += s.sp) dxf.line(x, s.cover, x, s.B - s.cover, 'REBAR_MAIN');
    for (let y = s.cover; y <= s.B - s.cover; y += s.sp) dxf.line(s.cover, y, s.B - s.cover, y, 'REBAR_MAIN');
    dxf.dimH(0, s.B, -170, `B=${s.B}mm`, 70);
    dxf.text(0, s.B + 110, 75, `FOOTING PLAN ${s.B}x${s.B}mm (${s.steelTxt})`, 'TEXT');
    const sx = s.B + 420;
    dxf.rect(sx, 0, s.B, s.D, 'CONCRETE');
    dxf.rect(sx + c0, s.D, s.col, 420, 'CONCRETE');
    dxf.line(sx + s.cover, s.cover, sx + s.B - s.cover, s.cover, 'REBAR_MAIN');
    dxf.dimV(sx + s.B + 55, 0, s.D, `D=${s.D}`, 60);
    return dxf.build();
  }

  function downloadDXF(filename, content) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'application/dxf' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    notify(`Downloaded ${filename}`);
  }

  function renderDXFPreview(type) {
    const svg = document.getElementById('dxf-preview-svg');
    const meta = document.getElementById('dxf-spec-meta');
    if (!svg) return;
    const s = getDXFSpec(type);
    if (type === 'beam') {
      if (meta) meta.textContent = `${s.b}×${s.D} mm · Span ${(s.L / 1000).toFixed(2)} m · ${s.nBot}-${s.diaBot}# bottom · 8# @ ${s.stSp} c/c`;
      const stCount = Math.min(20, Math.max(6, Math.round(s.L / s.stSp / 2)));
      svg.innerHTML = `<rect width="680" height="260" fill="#fff" rx="8"/>
        <text x="20" y="26" font-size="11" font-weight="700" fill="#111827">BEAM ELEVATION (${s.L} × ${s.D} mm)</text>
        <rect x="20" y="45" width="420" height="120" fill="#fff" stroke="#111827" stroke-width="2"/>
        <line x1="28" y1="55" x2="432" y2="55" stroke="#b91c1c" stroke-width="2.5"/>
        <line x1="28" y1="155" x2="432" y2="155" stroke="#b91c1c" stroke-width="3"/>
        ${Array.from({ length: stCount }, (_, i) => `<line x1="${32 + (396 * i) / (stCount - 1)}" y1="55" x2="${32 + (396 * i) / (stCount - 1)}" y2="155" stroke="#15803d" stroke-width="1.2"/>`).join('')}
        <text x="230" y="190" text-anchor="middle" font-size="10" font-weight="600" fill="#334155">L = ${s.L} mm · Stirrups 8# @ ${s.stSp} c/c</text>
        <text x="560" y="26" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">SECTION A-A</text>
        <rect x="505" y="45" width="110" height="145" fill="#fff" stroke="#111827" stroke-width="2"/>
        <rect x="515" y="55" width="90" height="125" fill="none" stroke="#15803d" stroke-width="1.8" rx="3"/>
        <circle cx="527" cy="67" r="4" fill="#b91c1c"/><circle cx="593" cy="67" r="4" fill="#b91c1c"/>
        ${Array.from({ length: s.nBot }, (_, i) => `<circle cx="${(s.nBot === 1 ? 560 : 527 + (66 * i) / (s.nBot - 1)).toFixed(1)}" cy="168" r="5" fill="#b91c1c"/>`).join('')}
        <text x="560" y="212" text-anchor="middle" font-size="10" fill="#334155">${s.b} × ${s.D} mm</text>`;
    } else if (type === 'column') {
      if (meta) meta.textContent = `${s.shape === 'circ' ? 'Circular Ø' + s.b : s.b + '×' + s.d} mm · ${s.nBars}-${s.dia}# bars · ${s.tiesTxt}`;
      if (s.shape === 'circ') {
        svg.innerHTML = `<rect width="680" height="260" fill="#fff" rx="8"/>
          <text x="340" y="28" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">CIRCULAR COLUMN (Ø${s.b} mm · ${s.nBars}-${s.dia}#)</text>
          <circle cx="340" cy="135" r="82" fill="#fff" stroke="#111827" stroke-width="2.2"/>
          <circle cx="340" cy="135" r="68" fill="none" stroke="#15803d" stroke-width="2"/>
          ${Array.from({ length: s.nBars }, (_, i) => { const a = (2 * Math.PI * i) / s.nBars; return `<circle cx="${(340 + 60 * Math.cos(a)).toFixed(1)}" cy="${(135 + 60 * Math.sin(a)).toFixed(1)}" r="6" fill="#b91c1c"/>`; }).join('')}
          <text x="340" y="242" text-anchor="middle" font-size="10" fill="#334155">${esc(s.tiesTxt)} · Cover 40 mm</text>`;
      } else {
        svg.innerHTML = `<rect width="680" height="260" fill="#fff" rx="8"/>
          <text x="340" y="28" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">RECT COLUMN (${s.b}×${s.d} mm · ${s.nBars}-${s.dia}#)</text>
          <rect x="260" y="45" width="160" height="165" fill="#fff" stroke="#111827" stroke-width="2.2"/>
          <rect x="276" y="61" width="128" height="133" fill="none" stroke="#15803d" stroke-width="2" rx="4"/>
          ${(() => {
            const pts = [[288, 73], [392, 73], [392, 182], [288, 182]];
            let rem = Math.max(0, s.nBars - 4);
            const perSide = Math.ceil(rem / 2);
            for (let i = 1; i <= perSide && rem > 0; i++) {
              const yy = 73 + (109 * i) / (perSide + 1);
              pts.push([288, yy]); rem--;
              if (rem > 0) { pts.push([392, yy]); rem--; }
            }
            return pts.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="#b91c1c"/>`).join('');
          })()}
          <text x="340" y="242" text-anchor="middle" font-size="10" fill="#334155">${esc(s.tiesTxt)} · Cover 40 mm</text>`;
      }
    } else {
      if (meta) meta.textContent = `Footing ${s.B}×${s.B}×${s.D} mm · Col ${s.col}×${s.col} mm · Mesh ${s.steelTxt}`;
      svg.innerHTML = `<rect width="680" height="260" fill="#fff" rx="8"/>
        <text x="165" y="26" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">PLAN (${s.B}×${s.B} mm)</text>
        <rect x="75" y="42" width="180" height="180" fill="#fff" stroke="#111827" stroke-width="2"/>
        ${Array.from({ length: 7 }, (_, i) => `<line x1="${90 + i * 25}" y1="52" x2="${90 + i * 25}" y2="212" stroke="#b91c1c" stroke-width="1.2"/><line x1="85" y1="${57 + i * 25}" x2="245" y2="${57 + i * 25}" stroke="#b91c1c" stroke-width="1.2"/>`).join('')}
        <rect x="143" y="110" width="44" height="44" fill="#e2e8f0" stroke="#111827" stroke-width="1.8"/>
        <text x="495" y="26" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">SECTION (D=${s.D} mm)</text>
        <rect x="375" y="135" width="240" height="70" fill="#fff" stroke="#111827" stroke-width="2"/>
        <rect x="468" y="65" width="54" height="70" fill="#e2e8f0" stroke="#111827" stroke-width="2"/>
        <line x1="388" y1="193" x2="602" y2="193" stroke="#b91c1c" stroke-width="3"/>
        <text x="495" y="242" text-anchor="middle" font-size="10" fill="#334155">Bottom Mesh: ${esc(s.steelTxt)}</text>`;
    }
  }

  /* =========================================================================
   * 3. BRANDED LAB REPORT PDF GENERATOR (WITH EDITABLE OBSERVATIONS!)
   * ========================================================================= */
  const LAB_EXPERIMENTS = {
    proctor: { title: 'Standard Proctor Compaction Test (MDD & OMC)', code: 'IS 2720 (Part 7): 1980', aim: 'To determine Optimum Moisture Content (OMC) and Maximum Dry Density (MDD) of soil.', apparatus: 'Standard mould (1000 cc), rammer (2.6 kg, 310 mm drop), balance, moisture tins, oven.', formula: 'ρ = (M₂ − M₁)/V  |  ρd = ρ / (1 + w/100)', cols: ['Trial', 'Water Content w (%)', 'Bulk Density (g/cc)', 'Dry Density ρd (g/cc)'], rows: [['1','8.0','1.92','1.78'],['2','11.5','2.08','1.87'],['3','14.0','2.16','1.89'],['4','16.5','2.13','1.83'],['5','19.0','2.06','1.73']], result: 'MDD = 1.89 g/cc at OMC = 14.0%.', viva: [['Difference between Standard & Modified Proctor?','Standard uses 2.6 kg / 310 mm drop (3 layers); Modified uses 4.9 kg / 450 mm drop (5 layers).'],['Why does dry density drop after OMC?','Excess water occupies voids and pushes soil grains apart.'],['What is the ZAV line?','Theoretical 100% saturation curve; real curves always lie below it.']] },
    directshear: { title: 'Direct Shear Test (c – φ Parameters)', code: 'IS 2720 (Part 13): 1986', aim: 'To determine cohesion (c) and friction angle (φ) using Mohr-Coulomb envelope.', apparatus: 'Shear box (60×60×25 mm), loading frame, proving ring, dial gauges.', formula: 'τ = c + σ · tan(φ)', cols: ['Test No.', 'Normal Stress σ (kPa)', 'Peak Shear Stress τ (kPa)'], rows: [['1','50','41.0'],['2','100','72.0'],['3','150','101.0']], result: 'Cohesion c ≈ 11.3 kPa, Angle φ ≈ 31.0°.', viva: [['Main drawback of Direct Shear Test?','Predetermined horizontal failure plane; drainage cannot be controlled.'],['What is c for pure dry sand?','c = 0 kPa.'],['Preferred test for soft saturated clay?','Unconfined Compression (UCC) or UU Triaxial.']] },
    jartest: { title: 'Jar Test — Optimum Alum Dose', code: 'IS 3025 (Part 10)', aim: 'To find the optimum alum dosage for minimum residual turbidity.', apparatus: 'Six-jar flocculator, turbidimeter, 1% alum solution, pipettes.', formula: 'Dose (mg/L) = (mL of 1% alum × 10) / Sample Vol (L)', cols: ['Jar', 'Alum Dose (mg/L)', 'Residual Turbidity (NTU)'], rows: [['1','10','28.5'],['2','20','12.4'],['3','30','4.2'],['4','40','2.8'],['5','50','5.6']], result: 'Optimum Alum Dose = 40 mg/L (2.8 NTU).', viva: [['Why does turbidity rise on overdose?','Charge reversal restabilizes colloidal particles.'],['Ideal pH range for alum?','pH 6.0 to 8.0.'],['Rapid mix vs flocculation rpm?','Rapid: 100–120 rpm (1–2 min); Slow: 25–30 rpm (15–20 min).']] },
    cube: { title: 'Concrete Cube Compressive Strength', code: 'IS 516 & IS 456 Cl. 16', aim: 'To determine 28-day compressive strength of 150 mm concrete cubes.', apparatus: 'CTM (2000 kN), 150 mm moulds, tamping rod, curing tank.', formula: 'fck = P (N) / 22,500 (mm²)', cols: ['Cube', 'Failure Load P (kN)', 'Strength (MPa)'], rows: [['1','640','28.44'],['2','662','29.42'],['3','655','29.11']], result: 'Mean 28-day strength = 28.99 MPa (PASS for M25).', viva: [['Standard CTM loading rate?','14 N/mm²/min (~315 kN/min).'],['Why SSD testing?','Consistent moisture condition for comparison.'],['When is a 3-cube result invalid?','Variation > ±15% of mean.']] },
    bulking: { title: 'Bulking of Fine Aggregate (Sand)', code: 'IS 2386 (Part 3)', aim: 'To find percentage bulking of sand for volume batch correction.', apparatus: '250 mL cylinder, glass rod, balance.', formula: 'Bulking (%) = [(h₁ − h₂)/h₂] × 100', cols: ['Trial', 'Water (%)', 'Damp h₁ (mL)', 'Submerged h₂ (mL)', 'Bulking (%)'], rows: [['1','2','214','200','7.0'],['2','4','246','200','23.0'],['3','6','252','200','26.0']], result: 'Peak bulking ≈ 26% at 6% moisture.', viva: [['Why does sand bulk more than gravel?','Much higher specific surface area for water films.'],['Does bulking affect weight batching?','No, only moisture adjustment for w/c ratio.'],['When is bulking zero?','Fully inundated (flooded) sand.']] },
    cement: { title: 'Cement Fineness & Setting Time', code: 'IS 4031 (Parts 1, 4 & 5)', aim: 'To determine normal consistency, IST, FST & sieve fineness of OPC.', apparatus: 'Vicat apparatus, 90 µm sieve, stopwatch.', formula: 'Fineness (%) = (W_retained / W_total) × 100 ≤ 10%', cols: ['Property', 'Observed Value'], rows: [['Consistency (P)','30%'],['Initial Setting Time','95 min'],['Final Setting Time','290 min'],['90 µm Residue','4.2%']], result: 'Sample conforms to IS 269 / IS 12269 limits.', viva: [['Role of gypsum?','Retards flash set of C₃A (3–5%).'],['Water for Le Chatelier soundness?','0.78 × P.'],['Effect of coarse cement?','Slow hydration and lower early strength.']] },
    atterberg: { title: 'Atterberg Limits & Soil Classification', code: 'IS 2720 (Part 5) & IS 1498', aim: 'To determine LL, PL, PI and classify fine-grained soil.', apparatus: 'Casagrande cup, grooving tool, glass plate, oven.', formula: 'PI = LL − PL  |  A-line = 0.73(LL − 20)', cols: ['Parameter', 'Value (%)'], rows: [['Liquid Limit (LL)','46.0'],['Plastic Limit (PL)','22.0'],['Plasticity Index (PI)','24.0']], result: 'Classified as CI (Clay of Medium Plasticity).', viva: [['Blows for Liquid Limit?','25 blows for 12 mm groove closure.'],['Plastic Limit thread dia?','3 mm just crumbling.'],['Negative LI means?','Semi-solid / brittle state.']] },
    cbr: { title: 'California Bearing Ratio (CBR) Test', code: 'IS 2720 (Part 16) & IRC:37', aim: 'To evaluate subgrade strength of pavement soil.', apparatus: 'CBR mould, 50 mm plunger, loading frame.', formula: 'CBR (%) = (P_test / P_std) × 100', cols: ['Penetration (mm)', 'Test Load (kg)', 'Std Load (kg)', 'CBR (%)'], rows: [['2.5','118','1370','8.61'],['5.0','165','2055','8.03']], result: 'Design CBR = 8.61%.', viva: [['If 5.0 mm CBR > 2.5 mm CBR?','Repeat test; adopt 5.0 mm if repeated.'],['Why 4-day soaking?','Worst monsoon saturation condition.'],['Min surcharge weight?','2.5 kg annular (min 5 kg total).']] },
    venturi: { title: 'Venturimeter Discharge Coefficient (Cd)', code: 'Fluid Mechanics Lab', aim: 'To calibrate horizontal venturimeter and determine Cd.', apparatus: 'Venturimeter, U-tube manometer, collecting tank, stopwatch.', formula: 'Cd = Q_act / Q_th', cols: ['Run', 'Manometer h (cm)', 'Q_act (m³/s)', 'Cd'], rows: [['1','14.0','0.00215','0.968'],['2','21.5','0.00266','0.967'],['3','29.0','0.00308','0.963']], result: 'Average Cd = 0.966.', viva: [['Why smaller diverging angle?','Prevent boundary layer separation & head loss.'],['Venturi vs Orifice Cd?','Venturi 0.95–0.98 vs Orifice 0.60–0.65.'],['Typical d/D ratio?','0.33 to 0.75 (often 0.5).']] },
    bod: { title: 'BOD₅ & COD Wastewater Analysis', code: 'IS 3025 (Part 44 & 58)', aim: 'To compute BOD₅ and biodegradability ratio (BOD₅/COD).', apparatus: 'BOD incubator (20°C), 300 mL bottles, DO meter.', formula: 'BOD₅ = (DO_i − DO_f) × DF', cols: ['Parameter', 'Value (mg/L)'], rows: [['Initial DO','8.2'],['Final DO (5d)','4.1'],['COD','360']], result: 'BOD₅ = 205 mg/L · BOD/COD = 0.57 (biodegradable).', viva: [['Why 20°C for 5 days?','~68% of ultimate BOD exerted at 20°C.'],['BOD/COD < 0.3 means?','Mostly non-biodegradable industrial waste.'],['CPCB inland discharge BOD limit?','30 mg/L.']] },
  };

  function renderLabObsEditor() {
    const exp = LAB_EXPERIMENTS[str('lr-exp', 'proctor')] || LAB_EXPERIMENTS.proctor;
    const obsBox = document.getElementById('lr-obs-editor');
    const resEl = document.getElementById('lr-result');
    if (resEl) resEl.value = exp.result;
    if (!obsBox) return;
    const th = exp.cols.map((c) => `<th class="px-2 py-1.5 text-left font-semibold text-slate-600">${esc(c)}</th>`).join('');
    const tb = exp.rows.map((r, ri) =>
      `<tr class="border-t border-slate-200">${r.map((val, ci) => `<td class="p-1"><input data-lr-r="${ri}" data-lr-c="${ci}" value="${esc(val)}" class="w-full px-2 py-1 rounded border border-slate-200 text-xs font-mono bg-white text-slate-900"/></td>`).join('')}</tr>`
    ).join('');
    obsBox.innerHTML = `<div class="text-[11px] font-bold text-slate-700 mb-1">Editable Observation Table (enter your readings below):</div><div class="overflow-x-auto border border-slate-200 rounded-lg"><table class="w-full text-xs bg-slate-50"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
  }

  function generateLabReportPDF() {
    const exp = LAB_EXPERIMENTS[str('lr-exp', 'proctor')] || LAB_EXPERIMENTS.proctor;
    const stuName = str('lr-name', 'Student Name');
    const roll = str('lr-roll', '—');
    const college = str('lr-college', 'Department of Civil Engineering');
    const dept = str('lr-dept', 'B.Tech Civil Engineering');
    const batch = str('lr-batch', '—');
    const dt = str('lr-date', new Date().toISOString().slice(0, 10));
    const userResult = str('lr-result', exp.result);

    // Read user-edited rows directly from editor
    const rows = exp.rows.map((r, ri) => r.map((v, ci) => {
      const el = document.querySelector(`[data-lr-r="${ri}"][data-lr-c="${ci}"]`);
      return el ? el.value : v;
    }));

    let chartHtml = '';
    if (rows.length >= 3 && exp.cols.length >= 3) {
      const pts = rows.map((r) => [parseFloat(r[1]), parseFloat(r[r.length - 1])]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      if (pts.length >= 3) {
        const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
        const minY = Math.min(...pts.map((p) => p[1])) * 0.92, maxY = Math.max(...pts.map((p) => p[1])) * 1.05;
        const sx = (x) => 55 + ((x - minX) / Math.max(maxX - minX, 1e-6)) * 410;
        const sy = (y) => 155 - ((y - minY) / Math.max(maxY - minY, 1e-6)) * 125;
        const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ');
        chartHtml = `<div style="text-align:center;margin:12px 0;padding:10px;border:1px solid #cbd5e1;"><svg width="500" height="185" viewBox="0 0 500 185"><line x1="55" y1="155" x2="465" y2="155" stroke="#111" stroke-width="1.5"/><line x1="55" y1="25" x2="55" y2="155" stroke="#111" stroke-width="1.5"/><path d="${path}" fill="none" stroke="#b45309" stroke-width="2.5"/>${pts.map((p) => `<circle cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="4" fill="#111"/>`).join('')}<text x="260" y="177" text-anchor="middle" font-size="10">${esc(exp.cols[1])}</text><text x="20" y="90" text-anchor="middle" font-size="10" transform="rotate(-90 20 90)">${esc(exp.cols[exp.cols.length - 1])}</text></svg></div>`;
      }
    }

    const th = exp.cols.map((c) => `<th>${esc(c)}</th>`).join('');
    const tb = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
    const vivaHtml = exp.viva.map(([q, a], i) => `<div style="margin-bottom:7px;"><strong>Q${i + 1}. ${esc(q)}</strong><div style="color:#334155;">Ans: ${esc(a)}</div></div>`).join('');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(exp.title)}</title><style>@page{size:A4;margin:14mm;}body{font-family:Arial,sans-serif;color:#111;font-size:12px;line-height:1.45;padding:12px;}.frame{border:2px solid #111;padding:18px 22px;}h1{font-size:16px;margin:0;text-transform:uppercase;}h2{font-size:12px;text-transform:uppercase;border-bottom:1.5px solid #111;margin:13px 0 6px;}table{width:100%;border-collapse:collapse;font-size:11.5px;}th,td{border:1px solid #64748b;padding:5px 8px;text-align:center;}th{background:#f1f5f9;}.res{border:1.5px solid #111;background:#f8fafc;padding:8px 12px;font-weight:700;}.sigs{display:flex;justify-content:space-between;margin-top:34px;font-size:11px;}.sigs div{border-top:1px solid #333;padding-top:4px;width:28%;text-align:center;}@media print{.no-print{display:none;}body{padding:0;}}</style></head><body><div class="no-print" style="text-align:right;margin-bottom:10px;"><button onclick="window.print()" style="padding:8px 16px;background:#111;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer;">Print / Save as PDF</button></div><div class="frame"><div style="text-align:center;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px;"><h1>${esc(college)}</h1><div>${esc(dept)} · Laboratory Record</div><div style="font-size:14px;font-weight:800;margin-top:4px;">${esc(exp.title)}</div><div style="font-size:10.5px;">Standard: ${esc(exp.code)}</div></div><table style="margin-bottom:10px;"><tr><td><strong>Student:</strong> ${esc(stuName)}</td><td><strong>Roll No.:</strong> ${esc(roll)}</td></tr><tr><td><strong>Batch:</strong> ${esc(batch)}</td><td><strong>Date:</strong> ${esc(dt)}</td></tr></table><h2>1. Aim</h2><p>${esc(exp.aim)}</p><h2>2. Apparatus</h2><p>${esc(exp.apparatus)}</p><h2>3. Observation Table</h2><table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>${chartHtml ? `<h2>4. Graph</h2>${chartHtml}` : ''}<h2>${chartHtml ? '5' : '4'}. Formula</h2><div style="font-family:monospace;font-size:11px;background:#f8fafc;border:1px solid #cbd5e1;padding:6px 10px;">${esc(exp.formula)}</div><h2>${chartHtml ? '6' : '5'}. Result</h2><div class="res">${esc(userResult)}</div><h2>${chartHtml ? '7' : '6'}. Viva Voce Q&amp;A</h2>${vivaHtml}<div class="sigs"><div>Student Signature</div><div>Lab Instructor</div><div>Head of Department</div></div></div></body></html>`;
    const win = window.open('', '_blank', 'width=860,height=920');
    if (!win) { alert('Popup blocked! Allow popups to save PDF.'); return; }
    win.document.open(); win.document.write(html); win.document.close(); win.focus();
  }

  /* =========================================================================
   * 4. UNIVERSITY PYQ BANK
   * ========================================================================= */
  const PYQ_BANK = [
    { uni: 'MAKAUT', year: '2024', subject: 'RCC Design', code: 'IS 456 Cl. 38.1', tool: 'analyzer', q: 'Simply supported RCC beam 6.0 m (300×600 mm, M25, Fe500) with 20 kN/m UDL and 60 kN midspan point load.', ans: 'Vmax = 90.0 kN · Mmax = 180.0 kNm · Ast ≈ 1,315 mm²', vals: { 'beam-type': 'ss', 'beam-span': '6', 'beam-width': '300', 'beam-depth': '600', 'beam-fck': '25', 'beam-fy': '500', 'beam-bar-dia': '20' } },
    { uni: 'AKTU', year: '2023', subject: 'RCC Design', code: 'IS 456 Cl. 39.3', tool: 'column', q: 'Design short rectangular column 300×450 mm (M25, Fe415) for factored load Pu = 1,600 kN.', ans: 'Asc ≈ 1,030 mm² (6–16 mm bars).', vals: { 'col-shape': 'rect', 'col-b': '300', 'col-d': '450', 'col-pu': '1600', 'col-fck': '25', 'col-fy': '415', 'col-dia': '16' } },
    { uni: 'VTU', year: '2024', subject: 'RCC Design', code: 'IS 456 Cl. 26.5.3.1(b)', tool: 'column', q: 'Circular short column Ø400 mm carrying factored axial load 1,450 kN (M25, Fe500).', ans: 'Min 6 longitudinal bars mandatory.', vals: { 'col-shape': 'circ', 'col-b': '400', 'col-d': '400', 'col-pu': '1450', 'col-fck': '25', 'col-fy': '500', 'col-dia': '16' } },
    { uni: 'MAKAUT', year: '2023', subject: 'RCC Design', code: 'IS 456 Cl. 34', tool: 'footing', q: 'Isolated square pad footing for 400×400 mm column, load 1,000 kN, SBC = 180 kN/m² (M25, Fe500).', ans: 'Required area ≈ 6.11 m² → 2.5 m × 2.5 m pad.', vals: { 'ft-load': '1000', 'ft-sbc': '180', 'ft-depth': '500', 'ft-col': '400', 'ft-fck': '25', 'ft-fy': '500' } },
    { uni: 'SPPU', year: '2024', subject: 'Structural Analysis', code: 'DSM', tool: 'dsm', q: 'Single-bay fixed portal frame (6m × 4m, M25) with 25 kN/m beam UDL and 30 kN sway load.', ans: 'Loads straight into editable DSM Portal Frame.', presetDsm: 'portal_fixed' },
    { uni: 'Anna University', year: '2023', subject: 'Structural Analysis', code: 'DSM', tool: 'dsm', q: '12 m span, 4-bay steel Pratt roof truss carrying 40–60–40 kN nodal loads.', ans: 'Tension (green) & Compression (red).', presetDsm: 'truss_pratt' },
    { uni: 'VTU', year: '2023', subject: 'Structural Analysis', code: 'DSM', tool: 'dsm', q: '2-span continuous beam (5 m + 4 m) with 24 kN/m and 18 kN/m UDLs.', ans: 'Exact support moments & equilibrium check.', presetDsm: 'cont_beam' },
    { uni: 'MAKAUT', year: '2024', subject: 'Concrete Tech', code: 'IS 10262:2019', tool: 'concrete', q: 'Proportion M25 concrete mix (OPC 43, 20 mm aggregate, Zone II sand, 75 mm slump).', ans: 'Target mean strength = 31.6 MPa.', vals: {} },
    { uni: 'Anna University', year: '2024', subject: 'Geotech', code: 'IS 1498', tool: 'geotech', q: 'Classify fine-grained soil with LL = 46%, PL = 22% using A-line.', ans: 'PI = 24% > A-line → CI.', vals: { 'at-ll': '46', 'at-pl': '22' } },
    { uni: 'RGPV', year: '2024', subject: 'Hydraulics', code: 'Manning / Venturi', tool: 'hydraulics', q: 'Open-channel Manning discharge & Venturimeter Cd calibration.', ans: 'Typical Venturimeter Cd = 0.95–0.98.', vals: {} },
    { uni: 'VTU', year: '2024', subject: 'Highway', code: 'IS 2720 P16', tool: 'highway', q: 'Compute CBR from 2.5 mm and 5.0 mm penetration loads.', ans: 'Std loads: 1370 kg & 2055 kg.', vals: { 'cb-l25': '118', 'cb-l50': '165' } },
    { uni: 'MAKAUT', year: '2023', subject: 'Environmental', code: 'IS 3025', tool: 'environmental', q: 'Calculate 5-day BOD₅ & BOD/COD biodegradability ratio.', ans: 'Ratio > 0.5 → biodegradable.', vals: {} },
  ];

  function renderPYQBank() {
    const list = document.getElementById('pyq-list');
    if (!list) return;
    const uniF = str('pyq-uni-filter', 'All'), subF = str('pyq-sub-filter', 'All');
    const items = PYQ_BANK.filter((p) => (uniF === 'All' || p.uni === uniF) && (subF === 'All' || p.subject === subF));
    if (!items.length) { list.innerHTML = `<div class="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">No questions match that filter.</div>`; return; }
    list.innerHTML = items.map((p) => `<div class="p-4 rounded-xl bg-white border border-slate-200 hover:border-slate-500 transition flex flex-col gap-2"><div class="flex flex-wrap gap-1.5 text-[10.5px] font-bold"><span class="px-2 py-0.5 rounded bg-slate-900 text-white">${esc(p.uni)} ${esc(p.year)}</span><span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700">${esc(p.subject)}</span><span class="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">${esc(p.code)}</span></div><p class="text-xs sm:text-[13px] text-slate-800 font-medium">${esc(p.q)}</p><div class="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"><strong>Hint:</strong> ${esc(p.ans)}</div><div class="flex justify-end"><button type="button" data-pyq-idx="${PYQ_BANK.indexOf(p)}" class="pyq-load-btn px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold">Load into Tool →</button></div></div>`).join('');
    list.querySelectorAll('.pyq-load-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = PYQ_BANK[parseInt(btn.getAttribute('data-pyq-idx'), 10)];
        if (!item) return;
        document.querySelector(`.sidebar-btn[data-nav="${item.tool}"]`)?.click();
        setTimeout(() => {
          if (item.presetDsm) {
            const sel = document.getElementById('dsm-preset');
            if (sel) sel.value = item.presetDsm;
            renderDSMInputForm(item.presetDsm);
            runDSM(false, true);
          } else if (item.vals) {
            Object.entries(item.vals).forEach(([id, val]) => {
              const el = document.getElementById(id);
              if (el) { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
            });
            if (item.tool === 'analyzer') document.getElementById('analyze-btn')?.click();
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
          notify(`Loaded ${item.uni} ${item.year} PYQ`);
        }, 80);
      });
    });
  }

  function initV37() {
    // 1. DSM
    const dsmPreset = document.getElementById('dsm-preset');
    const dsmSolve = document.getElementById('dsm-solve-btn');
    const dsmDef = document.getElementById('dsm-show-def');
    const dsmJsonBtn = document.getElementById('dsm-solve-json-btn');
    if (dsmPreset) {
      dsmPreset.addEventListener('change', () => { renderDSMInputForm(dsmPreset.value); runDSM(false, false); });
      renderDSMInputForm(dsmPreset.value || 'portal_fixed');
      runDSM(false, false);
    }
    if (dsmSolve) dsmSolve.addEventListener('click', () => runDSM(false, true));
    if (dsmDef) dsmDef.addEventListener('change', () => runDSM(false, false));
    if (dsmJsonBtn) dsmJsonBtn.addEventListener('click', () => runDSM(true, true));

    // 2. DXF
    document.querySelectorAll('[data-dxf-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        curDxfType = tab.getAttribute('data-dxf-tab');
        document.querySelectorAll('[data-dxf-tab]').forEach((t) => {
          t.className = t === tab ? 'px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold' : 'px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50';
        });
        renderDXFInputForm(curDxfType);
        renderDXFPreview(curDxfType);
      });
    });
    renderDXFInputForm('beam');
    renderDXFPreview('beam');
    document.getElementById('dxf-refresh-btn')?.addEventListener('click', () => { renderDXFInputForm(curDxfType); renderDXFPreview(curDxfType); notify('Synced with live calculator inputs'); });
    document.getElementById('dxf-download-btn')?.addEventListener('click', () => {
      const s = getDXFSpec(curDxfType);
      if (curDxfType === 'beam') downloadDXF(`beam_${s.b}x${s.D}_detailing.dxf`, buildBeamDXF(s));
      else if (curDxfType === 'column') downloadDXF(`column_${s.shape}_${s.b}mm_detailing.dxf`, buildColumnDXF(s));
      else downloadDXF(`footing_${s.B}mm_detailing.dxf`, buildFootingDXF(s));
    });
    const oldBeamDxf = document.getElementById('export-dxf-btn');
    if (oldBeamDxf) {
      const cloned = oldBeamDxf.cloneNode(true);
      oldBeamDxf.parentNode.replaceChild(cloned, oldBeamDxf);
      cloned.addEventListener('click', () => {
        const r = window.lastResults;
        const s = r && r.span ? {
          title: r.title || 'RCC Beam',
          L: Math.round(r.span * 1000),
          b: Math.round(r.widthMm || 300),
          D: Math.round(r.depthMm || 500),
          nBot: Math.max(2, Math.round(r.barCount || 4)),
          diaBot: Math.round(r.barDia || 16),
          nTop: 2, diaTop: 12, stDia: 8,
          stSp: Math.round(r.spacingMm || 150),
          cover: 35,
        } : getDXFSpec('beam');
        downloadDXF(`${(s.title || 'beam').replace(/[^a-z0-9]/gi, '_').toLowerCase()}_detailing.dxf`, buildBeamDXF(s));
      });
    }

    // 3. Lab Report
    const lrExp = document.getElementById('lr-exp');
    if (lrExp) { lrExp.addEventListener('change', renderLabObsEditor); renderLabObsEditor(); }
    document.getElementById('lr-generate-btn')?.addEventListener('click', generateLabReportPDF);

    // 4. PYQ
    document.getElementById('pyq-uni-filter')?.addEventListener('change', renderPYQBank);
    document.getElementById('pyq-sub-filter')?.addEventListener('change', renderPYQBank);
    renderPYQBank();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initV37);
  else initV37();
})();
