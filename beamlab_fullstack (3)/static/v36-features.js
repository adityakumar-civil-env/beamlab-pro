/* BeamLab Pro v36 — Killer Features Engine
 * 1. 2D Portal Frame, Truss & Multi-Span Continuous Beam Solver (Direct Stiffness Method)
 * 2. Layered AutoCAD R12 .dxf Detailing Exporter (Beam, Column, Footing) + Live SVG Preview
 * 3. Branded College Lab Report Generator (Print-to-PDF with Chart, Formulas & 3 Viva Q&As)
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
      notify._tm = setTimeout(() => t.classList.add('opacity-0', 'pointer-events-none'), 3200);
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
      if (Math.abs(M[maxR][i]) < 1e-12) return null; // unstable/singular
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

    // Nodal loads (kN, kNm)
    (model.nodalLoads || []).forEach((ld) => {
      const idx = nodeIdx[ld.node];
      if (idx == null) return;
      const base = idx * dofPerNode;
      F[base] += ld.fx || 0;
      F[base + 1] += ld.fy || 0;
      if (!isTruss) F[base + 2] += ld.mz || 0;
    });

    // Assemble elements (E in kN/m^2, A in m^2, I in m^4, coords in m)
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
      const w = m.w || 0; // local transverse UDL (+ upward, typically negative downward)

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
        const Tt = transpose(T);
        const kGlob = matMul(matMul(Tt, kLocal), T);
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
        // Fixed-end forces in local coords for uniform transverse load w (+ upward)
        // Reaction to w: f = [0, -wL/2, -wL^2/12, 0, -wL/2, +wL^2/12]
        const fFixedLocal = [0, (-w * L) / 2, (-w * L * L) / 12, 0, (-w * L) / 2, (w * L * L) / 12];
        // Equivalent nodal load = -fFixedGlobal
        const fEqGlob = matVec(Tt, fFixedLocal.map((v) => -v));
        const map = [i1 * 3, i1 * 3 + 1, i1 * 3 + 2, i2 * 3, i2 * 3 + 1, i2 * 3 + 2];
        for (let r = 0; r < 6; r++) {
          F[map[r]] += fEqGlob[r];
          for (let q = 0; q < 6; q++) K[map[r]][map[q]] += kGlob[r][q];
        }
        elemData.push({ m, L, c, s, T, kLocal, fFixedLocal, map, w });
      }
    }

    // Restrained DOFs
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
      return { error: 'Structure is unstable or under-supported (singular stiffness matrix). Check supports and connectivity.' };
    }

    const u = new Array(nDof).fill(0);
    free.forEach((d, idx) => { u[d] = uf[idx]; });

    // Reactions R = K*u - F (where F includes equivalent nodal loads from member UDL)
    const Ku = matVec(K, u);
    const R = Ku.map((val, i) => val - F[i]);

    // Member end forces in local coords
    const memberResults = elemData.map((ed) => {
      const uGlob = ed.map.map((d) => u[d]);
      const uLocal = matVec(ed.T, uGlob);
      const fLocal = matVec(ed.kLocal, uLocal).map((val, idx) => val + ed.fFixedLocal[idx]);
      if (isTruss) {
        // Positive tension = fLocal[2] (axial force at j)
        const axial = fLocal[2];
        return {
          id: ed.m.id,
          i: ed.m.i,
          j: ed.m.j,
          L: ed.L,
          axial,
          type: axial > 1e-4 ? 'Tension' : axial < -1e-4 ? 'Compression' : 'Zero',
          uLocal,
        };
      }
      // Midspan moment approx for parabolic UDL diagram
      const mStart = fLocal[2];
      const mEnd = fLocal[5];
      const vStart = fLocal[1];
      const w = ed.w || 0;
      // Local beam deflection/moment sign: M(x) = -mStart + vStart*x + w*x^2/2
      let mMaxAbs = Math.max(Math.abs(mStart), Math.abs(mEnd));
      if (Math.abs(w) > 1e-9) {
        const xCrit = -vStart / w;
        if (xCrit > 0 && xCrit < ed.L) {
          const mCrit = -mStart + vStart * xCrit + 0.5 * w * xCrit * xCrit;
          if (Math.abs(mCrit) > mMaxAbs) mMaxAbs = Math.abs(mCrit);
        }
      }
      return {
        id: ed.m.id,
        i: ed.m.i,
        j: ed.m.j,
        L: ed.L,
        n1: fLocal[0],
        v1: fLocal[1],
        m1: fLocal[2],
        n2: fLocal[3],
        v2: fLocal[4],
        m2: fLocal[5],
        axial: -fLocal[0],
        mMaxAbs,
        w,
      };
    });

    // Global static equilibrium check
    let sumFx = 0;
    let sumFy = 0;
    let sumM = 0;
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
        const W = ed.w * ed.L; // local transverse force
        const fx = -ed.s * W;
        const fy = ed.c * W;
        const mx = (n1.x + n2.x) / 2;
        const my = (n1.y + n2.y) / 2;
        sumFx += fx;
        sumFy += fy;
        sumM += fy * mx - fx * my;
      });
    }

    const reactions = model.nodes
      .map((nd, i) => {
        const base = i * dofPerNode;
        if (!nd.rx && !nd.ry && (isTruss || !nd.rz)) return null;
        return {
          node: nd.id,
          rx: nd.rx ? R[base] : 0,
          ry: nd.ry ? R[base + 1] : 0,
          mz: !isTruss && nd.rz ? R[base + 2] : 0,
        };
      })
      .filter(Boolean);

    const disp = model.nodes.map((nd, i) => {
      const base = i * dofPerNode;
      return {
        node: nd.id,
        ux: u[base],
        uy: u[base + 1],
        rz: isTruss ? 0 : u[base + 2],
      };
    });

    return {
      isTruss,
      nDof,
      freeCount: free.length,
      restrainedCount: restrained.size,
      disp,
      reactions,
      members: memberResults,
      eq: { sumFx, sumFy, sumM },
      ok: Math.abs(sumFx) < 0.05 && Math.abs(sumFy) < 0.05 && Math.abs(sumM) < 0.1,
    };
  }

  const DSM_PRESETS = {
    portal_fixed: {
      name: 'Single-Bay Fixed Portal Frame',
      type: 'frame',
      desc: '6 m × 4 m RCC Portal Frame (300×450 mm, M25, E = 25,000 MPa) with 25 kN/m beam UDL and 30 kN lateral sway load.',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true, rz: true },
        { id: 2, x: 0, y: 4, rx: false, ry: false, rz: false },
        { id: 3, x: 6, y: 4, rx: false, ry: false, rz: false },
        { id: 4, x: 6, y: 0, rx: true, ry: true, rz: true },
      ],
      members: [
        { id: 1, i: 1, j: 2, E: 25e6, A: 0.135, I: 0.002278, w: 0 },
        { id: 2, i: 2, j: 3, E: 25e6, A: 0.135, I: 0.002278, w: -25 },
        { id: 3, i: 3, j: 4, E: 25e6, A: 0.135, I: 0.002278, w: 0 },
      ],
      nodalLoads: [{ node: 2, fx: 30, fy: 0, mz: 0 }],
    },
    portal_pinned: {
      name: 'Single-Bay Pinned Portal Frame',
      type: 'frame',
      desc: '6 m × 4 m Steel/RCC Portal Frame with hinged bases, 20 kN/m roof UDL & 20 kN wind load.',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true, rz: false },
        { id: 2, x: 0, y: 4, rx: false, ry: false, rz: false },
        { id: 3, x: 6, y: 4, rx: false, ry: false, rz: false },
        { id: 4, x: 6, y: 0, rx: true, ry: true, rz: false },
      ],
      members: [
        { id: 1, i: 1, j: 2, E: 25e6, A: 0.12, I: 0.0016, w: 0 },
        { id: 2, i: 2, j: 3, E: 25e6, A: 0.12, I: 0.0020, w: -20 },
        { id: 3, i: 3, j: 4, E: 25e6, A: 0.12, I: 0.0016, w: 0 },
      ],
      nodalLoads: [{ node: 2, fx: 20, fy: 0, mz: 0 }],
    },
    cont_beam: {
      name: '2-Span Continuous Beam (Propped)',
      type: 'frame',
      desc: '2-span continuous beam (5 m + 4 m) with uniform load 24 kN/m on Span 1 & 18 kN/m on Span 2 (300×500 mm, M25).',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true, rz: false },
        { id: 2, x: 5, y: 0, rx: false, ry: true, rz: false },
        { id: 3, x: 9, y: 0, rx: false, ry: true, rz: false },
      ],
      members: [
        { id: 1, i: 1, j: 2, E: 25e6, A: 0.15, I: 0.003125, w: -24 },
        { id: 2, i: 2, j: 3, E: 25e6, A: 0.15, I: 0.003125, w: -18 },
      ],
      nodalLoads: [],
    },
    truss_pratt: {
      name: 'Pratt Roof Truss (4-Bay, Steel)',
      type: 'truss',
      desc: '12 m span, 3 m rise steel Pratt truss (E = 200 GPa, A = 1,200 mm²) with gravity loads at top chord joints.',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true },
        { id: 2, x: 3, y: 0, rx: false, ry: false },
        { id: 3, x: 6, y: 0, rx: false, ry: false },
        { id: 4, x: 9, y: 0, rx: false, ry: false },
        { id: 5, x: 12, y: 0, rx: false, ry: true },
        { id: 6, x: 3, y: 3, rx: false, ry: false },
        { id: 7, x: 6, y: 3, rx: false, ry: false },
        { id: 8, x: 9, y: 3, rx: false, ry: false },
      ],
      members: [
        { id: 1, i: 1, j: 2, E: 200e6, A: 0.0012 },
        { id: 2, i: 2, j: 3, E: 200e6, A: 0.0012 },
        { id: 3, i: 3, j: 4, E: 200e6, A: 0.0012 },
        { id: 4, i: 4, j: 5, E: 200e6, A: 0.0012 },
        { id: 5, i: 6, j: 7, E: 200e6, A: 0.0012 },
        { id: 6, i: 7, j: 8, E: 200e6, A: 0.0012 },
        { id: 7, i: 1, j: 6, E: 200e6, A: 0.0012 },
        { id: 8, i: 2, j: 6, E: 200e6, A: 0.0012 },
        { id: 9, i: 2, j: 7, E: 200e6, A: 0.0012 },
        { id: 10, i: 3, j: 7, E: 200e6, A: 0.0012 },
        { id: 11, i: 4, j: 7, E: 200e6, A: 0.0012 },
        { id: 12, i: 4, j: 8, E: 200e6, A: 0.0012 },
        { id: 13, i: 5, j: 8, E: 200e6, A: 0.0012 },
      ],
      nodalLoads: [
        { node: 6, fx: 0, fy: -40 },
        { node: 7, fx: 0, fy: -60 },
        { node: 8, fx: 0, fy: -40 },
      ],
    },
    truss_king: {
      name: 'King-Post Roof Truss',
      type: 'truss',
      desc: '8 m span, 2.5 m height simple King-Post truss with 50 kN ridge load (E = 200 GPa, A = 1,000 mm²).',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true },
        { id: 2, x: 4, y: 0, rx: false, ry: false },
        { id: 3, x: 8, y: 0, rx: false, ry: true },
        { id: 4, x: 4, y: 2.5, rx: false, ry: false },
      ],
      members: [
        { id: 1, i: 1, j: 2, E: 200e6, A: 0.001 },
        { id: 2, i: 2, j: 3, E: 200e6, A: 0.001 },
        { id: 3, i: 1, j: 4, E: 200e6, A: 0.001 },
        { id: 4, i: 3, j: 4, E: 200e6, A: 0.001 },
        { id: 5, i: 2, j: 4, E: 200e6, A: 0.001 },
      ],
      nodalLoads: [{ node: 4, fx: 0, fy: -50 }],
    },
    truss_warren: {
      name: 'Warren Bridge Truss (3-Bay)',
      type: 'truss',
      desc: '9 m span equilateral Warren truss with 30 kN deck loads at lower nodes.',
      nodes: [
        { id: 1, x: 0, y: 0, rx: true, ry: true },
        { id: 2, x: 3, y: 0, rx: false, ry: false },
        { id: 3, x: 6, y: 0, rx: false, ry: false },
        { id: 4, x: 9, y: 0, rx: false, ry: true },
        { id: 5, x: 1.5, y: 2.598, rx: false, ry: false },
        { id: 6, x: 4.5, y: 2.598, rx: false, ry: false },
        { id: 7, x: 7.5, y: 2.598, rx: false, ry: false },
      ],
      members: [
        { id: 1, i: 1, j: 2, E: 200e6, A: 0.0015 },
        { id: 2, i: 2, j: 3, E: 200e6, A: 0.0015 },
        { id: 3, i: 3, j: 4, E: 200e6, A: 0.0015 },
        { id: 4, i: 5, j: 6, E: 200e6, A: 0.0015 },
        { id: 5, i: 6, j: 7, E: 200e6, A: 0.0015 },
        { id: 6, i: 1, j: 5, E: 200e6, A: 0.0015 },
        { id: 7, i: 5, j: 2, E: 200e6, A: 0.0015 },
        { id: 8, i: 2, j: 6, E: 200e6, A: 0.0015 },
        { id: 9, i: 6, j: 3, E: 200e6, A: 0.0015 },
        { id: 10, i: 3, j: 7, E: 200e6, A: 0.0015 },
        { id: 11, i: 7, j: 4, E: 200e6, A: 0.0015 },
      ],
      nodalLoads: [
        { node: 2, fx: 0, fy: -30 },
        { node: 3, fx: 0, fy: -30 },
      ],
    },
  };

  function renderDSMSvg(model, res, showDef) {
    const svg = document.getElementById('dsm-svg');
    if (!svg) return;
    const W = 720;
    const H = 320;
    const pad = 54;
    const xs = model.nodes.map((n) => n.x);
    const ys = model.nodes.map((n) => n.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 1);
    const spanY = Math.max(maxY - minY, 1);
    const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
    const offX = (W - spanX * scale) / 2 - minX * scale;
    const offY = (H + spanY * scale) / 2 + minY * scale;

    const px = (x) => offX + x * scale;
    const py = (y) => offY - y * scale;

    // Auto displacement magnification for visible deformed shape
    let maxU = 0;
    if (res && !res.error) {
      res.disp.forEach((d) => { maxU = Math.max(maxU, Math.hypot(d.ux, d.uy)); });
    }
    const defScale = maxU > 1e-12 ? Math.min((Math.min(W, H) * 0.11) / maxU, 2000) : 0;

    let out = `<defs><pattern id="dsmGrid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M 24 0 L 0 0 0 24" fill="none" stroke="#e5e7eb" stroke-width="0.7"/></pattern></defs>`;
    out += `<rect width="${W}" height="${H}" fill="url(#dsmGrid)" rx="8"/>`;

    const nodeMap = {};
    model.nodes.forEach((n, i) => { nodeMap[n.id] = { n, d: res && !res.error ? res.disp[i] : { ux: 0, uy: 0 } }; });

    // Original members (color coded by Tension/Compression for truss)
    model.members.forEach((m, idx) => {
      const a = nodeMap[m.i].n;
      const b = nodeMap[m.j].n;
      let stroke = '#1f2937';
      let label = `M${m.id}`;
      if (res && !res.error && res.members[idx]) {
        const mr = res.members[idx];
        if (res.isTruss) {
          stroke = mr.type === 'Tension' ? '#047857' : mr.type === 'Compression' ? '#b91c1c' : '#64748b';
          label = `${mr.axial >= 0 ? '+' : ''}${mr.axial.toFixed(1)} kN`;
        } else {
          label = `M:${mr.mMaxAbs.toFixed(1)}`;
        }
      }
      out += `<line x1="${px(a.x).toFixed(1)}" y1="${py(a.y).toFixed(1)}" x2="${px(b.x).toFixed(1)}" y2="${py(b.y).toFixed(1)}" stroke="${stroke}" stroke-width="${res && res.isTruss ? 3 : 4}" stroke-linecap="round"/>`;
      const mx = (px(a.x) + px(b.x)) / 2;
      const my = (py(a.y) + py(b.y)) / 2;
      out += `<rect x="${(mx - 26).toFixed(1)}" y="${(my - 9).toFixed(1)}" width="52" height="16" rx="3" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1" stroke-width="0.6"/>`;
      out += `<text x="${mx.toFixed(1)}" y="${(my + 3).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${stroke}">${esc(label)}</text>`;
    });

    // Deformed overlay
    if (showDef && res && !res.error && defScale > 0) {
      model.members.forEach((m) => {
        const a = nodeMap[m.i];
        const b = nodeMap[m.j];
        const x1 = px(a.n.x) + a.d.ux * defScale;
        const y1 = py(a.n.y) - a.d.uy * defScale;
        const x2 = px(b.n.x) + b.d.ux * defScale;
        const y2 = py(b.n.y) - b.d.uy * defScale;
        out += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#b45309" stroke-width="2" stroke-dasharray="6,4"/>`;
      });
    }

    // Nodal loads arrows
    (model.nodalLoads || []).forEach((ld) => {
      const entry = nodeMap[ld.node];
      if (!entry) return;
      const x = px(entry.n.x);
      const y = py(entry.n.y);
      if (ld.fy) {
        const dir = ld.fy < 0 ? 1 : -1;
        out += `<line x1="${x}" y1="${y - 36 * dir}" x2="${x}" y2="${y - 8 * dir}" stroke="#dc2626" stroke-width="2"/>`;
        out += `<polygon points="${x},${y - 4 * dir} ${x - 4},${y - 12 * dir} ${x + 4},${y - 12 * dir}" fill="#dc2626"/>`;
        out += `<text x="${x + 6}" y="${y - 26 * dir}" font-size="9" font-weight="700" fill="#dc2626">${Math.abs(ld.fy)} kN</text>`;
      }
      if (ld.fx) {
        const dir = ld.fx > 0 ? 1 : -1;
        out += `<line x1="${x - 38 * dir}" y1="${y}" x2="${x - 10 * dir}" y2="${y}" stroke="#dc2626" stroke-width="2"/>`;
        out += `<polygon points="${x - 5 * dir},${y} ${x - 13 * dir},${y - 4} ${x - 13 * dir},${y + 4}" fill="#dc2626"/>`;
        out += `<text x="${x - 24 * dir}" y="${y - 8}" text-anchor="middle" font-size="9" font-weight="700" fill="#dc2626">${Math.abs(ld.fx)} kN</text>`;
      }
    });

    // Supports & Nodes
    model.nodes.forEach((n) => {
      const x = px(n.x);
      const y = py(n.y);
      if (n.rx && n.ry && n.rz) {
        out += `<rect x="${x - 12}" y="${y + 2}" width="24" height="8" fill="#334155" rx="1"/>`;
      } else if (n.rx && n.ry) {
        out += `<polygon points="${x},${y + 2} ${x - 9},${y + 15} ${x + 9},${y + 15}" fill="none" stroke="#334155" stroke-width="2"/>`;
      } else if (n.ry) {
        out += `<circle cx="${x}" cy="${y + 8}" r="6" fill="none" stroke="#334155" stroke-width="2"/>`;
      }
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

  function runDSMFromUI() {
    const rawEl = document.getElementById('dsm-json-input');
    const outEl = document.getElementById('dsm-results');
    const showDef = Boolean(document.getElementById('dsm-show-def')?.checked);
    if (!rawEl || !outEl) return;

    let model;
    try {
      model = JSON.parse(rawEl.value);
    } catch (e) {
      outEl.innerHTML = `<div class="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">Invalid JSON model: ${esc(e.message)}</div>`;
      return;
    }

    const res = solveDSM(model);
    renderDSMSvg(model, res, showDef);

    if (res.error) {
      outEl.innerHTML = `<div class="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">${esc(res.error)}</div>`;
      return;
    }

    const maxDispMm = Math.max(...res.disp.map((d) => Math.hypot(d.ux, d.uy) * 1000));
    const maxReact = Math.max(...res.reactions.map((r) => Math.hypot(r.rx, r.ry)));

    const reactRows = res.reactions
      .map(
        (r) =>
          `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">Node ${r.node}</td><td class="py-1.5 px-2 text-right font-mono">${r.rx.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${r.ry.toFixed(2)}</td>${res.isTruss ? '' : `<td class="py-1.5 px-2 text-right font-mono">${r.mz.toFixed(2)}</td>`}</tr>`
      )
      .join('');

    const dispRows = res.disp
      .map(
        (d) =>
          `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">N${d.node}</td><td class="py-1.5 px-2 text-right font-mono">${(d.ux * 1000).toFixed(3)}</td><td class="py-1.5 px-2 text-right font-mono">${(d.uy * 1000).toFixed(3)}</td>${res.isTruss ? '' : `<td class="py-1.5 px-2 text-right font-mono">${(d.rz * 1000).toFixed(3)}</td>`}</tr>`
      )
      .join('');

    const memRows = res.isTruss
      ? res.members
          .map(
            (m) =>
              `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">M${m.id} (${m.i}-${m.j})</td><td class="py-1.5 px-2 text-right font-mono">${m.L.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono font-bold ${m.type === 'Tension' ? 'text-emerald-700' : m.type === 'Compression' ? 'text-rose-700' : 'text-slate-500'}">${m.axial.toFixed(2)}</td><td class="py-1.5 px-2 text-center text-[11px] font-semibold">${m.type}</td></tr>`
          )
          .join('')
      : res.members
          .map(
            (m) =>
              `<tr class="border-t border-slate-200"><td class="py-1.5 px-2 font-semibold">M${m.id} (${m.i}-${m.j})</td><td class="py-1.5 px-2 text-right font-mono">${m.L.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.axial.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.v1.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.m1.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono">${m.m2.toFixed(2)}</td><td class="py-1.5 px-2 text-right font-mono font-bold">${m.mMaxAbs.toFixed(2)}</td></tr>`
          )
          .join('');

    outEl.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div class="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div class="text-[11px] text-slate-500 uppercase font-semibold">DOFs Solved</div>
          <div class="text-lg font-extrabold text-slate-900">${res.freeCount} <span class="text-xs font-normal text-slate-500">/ ${res.nDof}</span></div>
        </div>
        <div class="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div class="text-[11px] text-slate-500 uppercase font-semibold">Max Displacement</div>
          <div class="text-lg font-extrabold text-slate-900">${maxDispMm.toFixed(2)} <span class="text-xs font-normal">mm</span></div>
        </div>
        <div class="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div class="text-[11px] text-slate-500 uppercase font-semibold">Max Reaction</div>
          <div class="text-lg font-extrabold text-slate-900">${maxReact.toFixed(1)} <span class="text-xs font-normal">kN</span></div>
        </div>
        <div class="p-3 rounded-lg ${res.ok ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'} border">
          <div class="text-[11px] ${res.ok ? 'text-emerald-700' : 'text-amber-700'} uppercase font-semibold">Equilibrium Check</div>
          <div class="text-sm font-extrabold ${res.ok ? 'text-emerald-800' : 'text-amber-800'}">${res.ok ? '✓ PASSED (ΣF=0, ΣM=0)' : 'Check Totals'}</div>
          <div class="text-[10px] font-mono text-slate-600">ΣFx=${res.eq.sumFx.toFixed(2)}, ΣFy=${res.eq.sumFy.toFixed(2)}</div>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div class="border border-slate-200 rounded-lg overflow-x-auto">
          <div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">Support Reactions (kN${res.isTruss ? '' : ', kNm'})</div>
          <table class="w-full text-xs">
            <thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Support</th><th class="py-1.5 px-2 text-right">Rx</th><th class="py-1.5 px-2 text-right">Ry</th>${res.isTruss ? '' : '<th class="py-1.5 px-2 text-right">Mz</th>'}</tr></thead>
            <tbody>${reactRows}</tbody>
          </table>
        </div>
        <div class="border border-slate-200 rounded-lg overflow-x-auto">
          <div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">Nodal Displacements (mm${res.isTruss ? '' : ', mrad'})</div>
          <table class="w-full text-xs">
            <thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Node</th><th class="py-1.5 px-2 text-right">uₓ</th><th class="py-1.5 px-2 text-right">uᵧ</th>${res.isTruss ? '' : '<th class="py-1.5 px-2 text-right">θz</th>'}</tr></thead>
            <tbody>${dispRows}</tbody>
          </table>
        </div>
      </div>

      <div class="border border-slate-200 rounded-lg overflow-x-auto mb-3">
        <div class="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">${res.isTruss ? 'Truss Member Axial Forces (kN)' : 'Frame / Beam Member End Forces (kN, kNm)'}</div>
        <table class="w-full text-xs">
          ${
            res.isTruss
              ? '<thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Member</th><th class="py-1.5 px-2 text-right">L (m)</th><th class="py-1.5 px-2 text-right">Axial (kN)</th><th class="py-1.5 px-2 text-center">State</th></tr></thead>'
              : '<thead class="text-slate-500 bg-white"><tr><th class="py-1.5 px-2 text-left">Member</th><th class="py-1.5 px-2 text-right">L (m)</th><th class="py-1.5 px-2 text-right">Axial</th><th class="py-1.5 px-2 text-right">V₁</th><th class="py-1.5 px-2 text-right">M₁</th><th class="py-1.5 px-2 text-right">M₂</th><th class="py-1.5 px-2 text-right">|M|max</th></tr></thead>'
          }
          <tbody>${memRows}</tbody>
        </table>
      </div>

      <details class="border border-slate-200 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
        <summary class="font-bold cursor-pointer text-slate-900">Step-by-Step Direct Stiffness Method (DSM) Summary</summary>
        <ol class="list-decimal pl-5 mt-2 space-y-1">
          <li><strong>Degree of Freedom Mapping:</strong> ${model.nodes.length} nodes × ${res.isTruss ? '2 (uₓ, uᵧ)' : '3 (uₓ, uᵧ, θz)'} = <strong>${res.nDof} total DOFs</strong> (${res.restrainedCount} restrained, ${res.freeCount} free).</li>
          <li><strong>Local Element Stiffness [k']:</strong> Assembled ${res.isTruss ? 'EA/L axial bar' : '6×6 Euler-Bernoulli frame'} matrices and transformed via <code>[k] = [T]ᵀ [k'] [T]</code>.</li>
          <li><strong>Fixed-End Forces:</strong> Member UDLs converted to equivalent nodal loads <code>wL/2, ±wL²/12</code> in local axes and rotated to global coordinates.</li>
          <li><strong>Global System Solved:</strong> Partitioned <code>[K_ff]{u_f} = {F_f}</code> (${res.freeCount}×${res.freeCount}) using Gaussian elimination with partial pivoting.</li>
          <li><strong>Back-Substitution:</strong> Computed reactions <code>{R} = [K]{u} − {F}</code> and member end forces <code>{f} = [k'][T]{u_e} + {f_fixed}</code>. Static check: <code>ΣFx = ${res.eq.sumFx.toFixed(4)} kN, ΣFy = ${res.eq.sumFy.toFixed(4)} kN, ΣM = ${res.eq.sumM.toFixed(4)} kNm</code>.</li>
        </ol>
      </details>
    `;
  }

  function loadDSMPreset(key) {
    const p = DSM_PRESETS[key];
    if (!p) return;
    const rawEl = document.getElementById('dsm-json-input');
    const descEl = document.getElementById('dsm-preset-desc');
    if (rawEl) {
      rawEl.value = JSON.stringify({ type: p.type, nodes: p.nodes, members: p.members, nodalLoads: p.nodalLoads }, null, 2);
    }
    if (descEl) descEl.textContent = p.desc;
    runDSMFromUI();
  }

  /* =========================================================================
   * 2. LAYERED AUTOCAD R12 .DXF DETAILING EXPORTER (BEAM, COLUMN, FOOTING)
   * ========================================================================= */
  class DXFBuilder {
    constructor() {
      this.ent = [];
    }
    line(x1, y1, x2, y2, layer = 'CONCRETE') {
      this.ent.push('0', 'LINE', '8', layer, '10', x1.toFixed(2), '20', y1.toFixed(2), '30', '0', '11', x2.toFixed(2), '21', y2.toFixed(2), '31', '0');
    }
    rect(x, y, w, h, layer = 'CONCRETE') {
      this.line(x, y, x + w, y, layer);
      this.line(x + w, y, x + w, y + h, layer);
      this.line(x + w, y + h, x, y + h, layer);
      this.line(x, y + h, x, y, layer);
    }
    circle(cx, cy, r, layer = 'REBAR_MAIN') {
      this.ent.push('0', 'CIRCLE', '8', layer, '10', cx.toFixed(2), '20', cy.toFixed(2), '30', '0', '40', r.toFixed(2));
    }
    text(x, y, h, val, layer = 'TEXT') {
      this.ent.push('0', 'TEXT', '8', layer, '10', x.toFixed(2), '20', y.toFixed(2), '30', '0', '40', h.toFixed(2), '1', String(val));
    }
    dimH(x1, x2, y, label, h = 45) {
      this.line(x1, y, x2, y, 'DIMENSIONS');
      this.line(x1, y - 20, x1, y + 20, 'DIMENSIONS');
      this.line(x2, y - 20, x2, y + 20, 'DIMENSIONS');
      this.text((x1 + x2) / 2 - label.length * h * 0.25, y + 14, h, label, 'DIMENSIONS');
    }
    dimV(x, y1, y2, label, h = 45) {
      this.line(x, y1, x, y2, 'DIMENSIONS');
      this.line(x - 20, y1, x + 20, y1, 'DIMENSIONS');
      this.line(x - 20, y2, x + 20, y2, 'DIMENSIONS');
      this.text(x + 14, (y1 + y2) / 2 - h * 0.4, h, label, 'DIMENSIONS');
    }
    build() {
      const layers = [
        ['CONCRETE', 7],
        ['REBAR_MAIN', 1],
        ['STIRRUPS', 3],
        ['DIMENSIONS', 4],
        ['TEXT', 2],
        ['CENTER', 6],
      ];
      const header = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC'];
      const tables = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length)];
      layers.forEach(([name, color]) => {
        tables.push('0', 'LAYER', '2', name, '70', '0', '62', String(color), '6', 'CONTINUOUS');
      });
      tables.push('0', 'ENDTAB', '0', 'ENDSEC');
      return [...header, ...tables, '0', 'SECTION', '2', 'ENTITIES', ...this.ent, '0', 'ENDSEC', '0', 'EOF'].join('\n');
    }
  }

  function readBeamSpec() {
    const r = window.lastResults;
    if (r && r.span) {
      return {
        title: r.title || 'RCC Beam',
        L: Math.round(r.span * 1000),
        b: Math.round(r.widthMm || 300),
        D: Math.round(r.depthMm || 500),
        cover: 35,
        nBot: Math.max(2, Math.round(r.barCount || 4)),
        diaBot: Math.round(r.barDia || 16),
        nTop: 2,
        diaTop: 12,
        stDia: 8,
        stSp: Math.round(r.spacingMm || 150),
      };
    }
    return {
      title: str('project-title', 'RCC Beam'),
      L: Math.round(num('beam-span', 6) * 1000),
      b: Math.round(num('beam-width', 300)),
      D: Math.round(num('beam-depth', 600)),
      cover: 35,
      nBot: 4,
      diaBot: Math.round(num('beam-bar-dia', 20)),
      nTop: 2,
      diaTop: 12,
      stDia: 8,
      stSp: 150,
    };
  }

  function buildBeamDXF(spec) {
    const dxf = new DXFBuilder();
    const { L, b, D, cover, nBot, diaBot, nTop, diaTop, stDia, stSp, title } = spec;
    // Elevation view at (0, 0)
    dxf.rect(0, 0, L, D, 'CONCRETE');
    // Support triangles
    dxf.line(-120, -140, 0, 0, 'CENTER');
    dxf.line(120, -140, 0, 0, 'CENTER');
    dxf.line(-120, -140, 120, -140, 'CENTER');
    dxf.line(L - 120, -140, L, 0, 'CENTER');
    dxf.line(L + 120, -140, L, 0, 'CENTER');
    dxf.line(L - 120, -140, L + 120, -140, 'CENTER');
    // Bottom & top longitudinal bars with end hooks
    dxf.line(cover, cover, L - cover, cover, 'REBAR_MAIN');
    dxf.line(cover, cover, cover, cover + 120, 'REBAR_MAIN');
    dxf.line(L - cover, cover, L - cover, cover + 120, 'REBAR_MAIN');
    dxf.line(cover, D - cover, L - cover, D - cover, 'REBAR_MAIN');
    dxf.line(cover, D - cover, cover, D - cover - 100, 'REBAR_MAIN');
    dxf.line(L - cover, D - cover, L - cover, D - cover - 100, 'REBAR_MAIN');
    // Stirrups along span
    for (let x = cover + 60; x <= L - cover - 40; x += Math.max(80, stSp)) {
      dxf.line(x, cover, x, D - cover, 'STIRRUPS');
    }
    dxf.dimH(0, L, -240, `L = ${L} mm`, 75);
    dxf.dimV(-160, 0, D, `D=${D}`, 65);
    dxf.text(0, D + 140, 85, `${title} — ELEVATION (b=${b} x D=${D} mm)`, 'TEXT');
    dxf.text(0, D + 260, 62, `Bottom: ${nBot}-${diaBot}# | Top: ${nTop}-${diaTop}# | Stirrups: ${stDia}# @ ${stSp} c/c | Cover: ${cover} mm`, 'TEXT');

    // Cross-section A-A placed beside elevation
    const sx = L + 500;
    const sy = 0;
    dxf.rect(sx, sy, b, D, 'CONCRETE');
    dxf.rect(sx + cover, sy + cover, b - 2 * cover, D - 2 * cover, 'STIRRUPS');
    // Bottom bars
    for (let i = 0; i < nBot; i++) {
      const bx = nBot === 1 ? sx + b / 2 : sx + cover + diaBot / 2 + 8 + ((b - 2 * cover - diaBot - 16) * i) / (nBot - 1);
      dxf.circle(bx, sy + cover + diaBot / 2 + 8, diaBot / 2, 'REBAR_MAIN');
    }
    // Top hanger bars
    for (let i = 0; i < nTop; i++) {
      const tx = nTop === 1 ? sx + b / 2 : sx + cover + diaTop / 2 + 8 + ((b - 2 * cover - diaTop - 16) * i) / (nTop - 1);
      dxf.circle(tx, sy + D - cover - diaTop / 2 - 8, diaTop / 2, 'REBAR_MAIN');
    }
    dxf.dimH(sx, sx + b, -140, `b=${b}`, 55);
    dxf.dimV(sx + b + 60, sy, sy + D, `D=${D}`, 55);
    dxf.text(sx - 20, D + 100, 65, 'SECTION A-A', 'TEXT');
    return dxf.build();
  }

  function readColumnSpec() {
    const shape = str('col-shape', 'rect');
    const b = Math.round(num('col-b', 300));
    const d = Math.round(num('col-d', shape === 'circ' ? b : 450));
    const dia = Math.round(num('col-dia', 16));
    const barsTxt = document.getElementById('col-bars')?.textContent || '6';
    const nMatch = barsTxt.match(/(\d+)/);
    const nBars = Math.max(shape === 'circ' ? 6 : 4, nMatch ? parseInt(nMatch[1], 10) : shape === 'circ' ? 6 : 4);
    const tiesTxt = document.getElementById('col-ties')?.textContent || '8mm @ 250 mm';
    return { shape, b, d, dia, nBars, tiesTxt, cover: 40 };
  }

  function buildColumnDXF(spec) {
    const dxf = new DXFBuilder();
    const { shape, b, d, dia, nBars, tiesTxt, cover } = spec;
    if (shape === 'circ') {
      const R = b / 2;
      dxf.circle(R, R, R, 'CONCRETE');
      dxf.circle(R, R, R - cover, 'STIRRUPS');
      const rb = R - cover - dia / 2 - 8;
      for (let i = 0; i < nBars; i++) {
        const ang = (2 * Math.PI * i) / nBars;
        dxf.circle(R + rb * Math.cos(ang), R + rb * Math.sin(ang), dia / 2, 'REBAR_MAIN');
      }
      dxf.dimH(0, b, -100, `DIA = ${b} mm`, 38);
      dxf.text(0, b + 90, 40, `CIRCULAR COLUMN (IS 456 Cl. 26.5.3.1(b))`, 'TEXT');
      dxf.text(0, b + 150, 32, `${nBars}-${dia}# Longitudinal | Ties: ${tiesTxt} | Cover: ${cover} mm`, 'TEXT');
    } else {
      dxf.rect(0, 0, b, d, 'CONCRETE');
      dxf.rect(cover, cover, b - 2 * cover, d - 2 * cover, 'STIRRUPS');
      // Place 4 corner bars + intermediate bars along long faces
      const r = dia / 2;
      const off = cover + r + 8;
      const pts = [
        [off, off],
        [b - off, off],
        [b - off, d - off],
        [off, d - off],
      ];
      let rem = nBars - 4;
      const perSide = Math.ceil(rem / 2);
      for (let i = 1; i <= perSide && rem > 0; i++) {
        const yy = off + ((d - 2 * off) * i) / (perSide + 1);
        pts.push([off, yy]); rem--;
        if (rem > 0) { pts.push([b - off, yy]); rem--; }
      }
      pts.forEach(([x, y]) => dxf.circle(x, y, r, 'REBAR_MAIN'));
      dxf.dimH(0, b, -90, `b=${b} mm`, 32);
      dxf.dimV(b + 50, 0, d, `D=${d} mm`, 32);
      dxf.text(0, d + 90, 38, `RCC COLUMN SECTION (${b}x${d} mm)`, 'TEXT');
      dxf.text(0, d + 145, 28, `${nBars}-${dia}# Bars | Ties: ${tiesTxt} | Cover: ${cover} mm`, 'TEXT');
    }
    return dxf.build();
  }

  function readFootingSpec() {
    const sideTxt = document.getElementById('ft-side')?.textContent || '2.0';
    const sm = sideTxt.match(/([\d.]+)/);
    const B = Math.round((sm ? parseFloat(sm[1]) : 2.0) * 1000);
    const col = Math.round(num('ft-col', 350));
    const D = Math.round(num('ft-depth', 450));
    const steelTxt = document.getElementById('ft-steel')?.textContent || '12mm @ 150 mm c/c';
    return { B, col, D, steelTxt, cover: 50 };
  }

  function buildFootingDXF(spec) {
    const dxf = new DXFBuilder();
    const { B, col, D, steelTxt, cover } = spec;
    // Plan View
    dxf.rect(0, 0, B, B, 'CONCRETE');
    const c0 = (B - col) / 2;
    dxf.rect(c0, c0, col, col, 'CONCRETE');
    // Mesh bars
    const step = Math.max(150, Math.round(B / 9));
    for (let x = cover; x <= B - cover; x += step) dxf.line(x, cover, x, B - cover, 'REBAR_MAIN');
    for (let y = cover; y <= B - cover; y += step) dxf.line(cover, y, B - cover, y, 'REBAR_MAIN');
    dxf.dimH(0, B, -180, `B = ${B} mm`, 70);
    dxf.dimV(-160, 0, B, `B=${B}`, 70);
    dxf.text(0, B + 120, 80, `ISOLATED FOOTING PLAN (${B}x${B} mm, Col ${col}x${col})`, 'TEXT');

    // Section View
    const sx = B + 450;
    dxf.rect(sx, 0, B, D, 'CONCRETE');
    dxf.rect(sx + c0, D, col, 450, 'CONCRETE');
    // Bottom steel with upward hooks
    dxf.line(sx + cover, cover, sx + B - cover, cover, 'REBAR_MAIN');
    dxf.line(sx + cover, cover, sx + cover, cover + 150, 'REBAR_MAIN');
    dxf.line(sx + B - cover, cover, sx + B - cover, cover + 150, 'REBAR_MAIN');
    // Starter bars into column
    dxf.line(sx + c0 + 40, cover + 20, sx + c0 + 40, D + 420, 'STIRRUPS');
    dxf.line(sx + c0 + col - 40, cover + 20, sx + c0 + col - 40, D + 420, 'STIRRUPS');
    dxf.dimH(sx, sx + B, -180, `B = ${B} mm`, 70);
    dxf.dimV(sx + B + 60, 0, D, `D=${D} mm`, 60);
    dxf.text(sx, D + 520, 75, `SECTION — Bottom Mesh: ${steelTxt}`, 'TEXT');
    return dxf.build();
  }

  function downloadDXF(filename, content) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'application/dxf' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    notify(`Downloaded ${filename} (AutoCAD R12 DXF)`);
  }

  function renderDXFPreview(type) {
    const svg = document.getElementById('dxf-preview-svg');
    const meta = document.getElementById('dxf-spec-meta');
    if (!svg) return;
    if (type === 'beam') {
      const s = readBeamSpec();
      if (meta) meta.textContent = `${s.title} · ${s.b}×${s.D} mm · Span ${(s.L / 1000).toFixed(2)} m · ${s.nBot}-${s.diaBot}# bottom · ${s.stDia}# @ ${s.stSp} c/c`;
      svg.innerHTML = `
        <rect width="680" height="260" fill="#fafafa" rx="8"/>
        <text x="20" y="26" font-size="11" font-weight="700" fill="#111827">BEAM ELEVATION (${s.L} × ${s.D} mm)</text>
        <rect x="20" y="45" width="420" height="120" fill="#fff" stroke="#111827" stroke-width="2"/>
        <line x1="28" y1="55" x2="432" y2="55" stroke="#b91c1c" stroke-width="2.5"/>
        <line x1="28" y1="155" x2="432" y2="155" stroke="#b91c1c" stroke-width="3"/>
        ${Array.from({ length: 16 }, (_, i) => `<line x1="${36 + i * 25}" y1="55" x2="${36 + i * 25}" y2="155" stroke="#15803d" stroke-width="1.2"/>`).join('')}
        <text x="230" y="190" text-anchor="middle" font-size="10" font-weight="600" fill="#334155">L = ${s.L} mm · Stirrups ${s.stDia}# @ ${s.stSp} c/c</text>
        <text x="560" y="26" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">SECTION A-A</text>
        <rect x="505" y="45" width="110" height="145" fill="#fff" stroke="#111827" stroke-width="2"/>
        <rect x="515" y="55" width="90" height="125" fill="none" stroke="#15803d" stroke-width="1.8" rx="3"/>
        <circle cx="527" cy="67" r="4" fill="#b91c1c"/><circle cx="593" cy="67" r="4" fill="#b91c1c"/>
        ${Array.from({ length: s.nBot }, (_, i) => `<circle cx="${(s.nBot === 1 ? 560 : 527 + (66 * i) / (s.nBot - 1)).toFixed(1)}" cy="168" r="5" fill="#b91c1c"/>`).join('')}
        <text x="560" y="212" text-anchor="middle" font-size="10" fill="#334155">${s.b} × ${s.D} mm</text>
        <text x="20" y="242" font-size="10" fill="#64748b">Layers: CONCRETE (7) · REBAR_MAIN (1) · STIRRUPS (3) · DIMENSIONS (4) · TEXT (2)</text>`;
    } else if (type === 'column') {
      const s = readColumnSpec();
      if (meta) meta.textContent = `${s.shape === 'circ' ? 'Circular' : 'Rectangular'} Column · ${s.shape === 'circ' ? `Ø${s.b}` : `${s.b}×${s.d}`} mm · ${s.nBars}-${s.dia}# bars · ${s.tiesTxt}`;
      if (s.shape === 'circ') {
        svg.innerHTML = `<rect width="680" height="260" fill="#fafafa" rx="8"/>
          <text x="340" y="28" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">CIRCULAR COLUMN SECTION (Ø${s.b} mm · ${s.nBars}-${s.dia}# Bars)</text>
          <circle cx="340" cy="135" r="82" fill="#fff" stroke="#111827" stroke-width="2.2"/>
          <circle cx="340" cy="135" r="68" fill="none" stroke="#15803d" stroke-width="2"/>
          ${Array.from({ length: s.nBars }, (_, i) => {
            const a = (2 * Math.PI * i) / s.nBars;
            return `<circle cx="${(340 + 60 * Math.cos(a)).toFixed(1)}" cy="${(135 + 60 * Math.sin(a)).toFixed(1)}" r="6" fill="#b91c1c"/>`;
          }).join('')}
          <text x="340" y="242" text-anchor="middle" font-size="10" fill="#334155">Ties: ${esc(s.tiesTxt)} · Cover: 40 mm · Min 6 bars (IS 456 Cl. 26.5.3.1(b))</text>`;
      } else {
        svg.innerHTML = `<rect width="680" height="260" fill="#fafafa" rx="8"/>
          <text x="340" y="28" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">RECTANGULAR COLUMN SECTION (${s.b}×${s.d} mm · ${s.nBars}-${s.dia}# Bars)</text>
          <rect x="260" y="45" width="160" height="165" fill="#fff" stroke="#111827" stroke-width="2.2"/>
          <rect x="276" y="61" width="128" height="133" fill="none" stroke="#15803d" stroke-width="2" rx="4"/>
          <circle cx="288" cy="73" r="6" fill="#b91c1c"/><circle cx="392" cy="73" r="6" fill="#b91c1c"/>
          <circle cx="288" cy="182" r="6" fill="#b91c1c"/><circle cx="392" cy="182" r="6" fill="#b91c1c"/>
          ${s.nBars >= 6 ? '<circle cx="288" cy="127" r="6" fill="#b91c1c"/><circle cx="392" cy="127" r="6" fill="#b91c1c"/>' : ''}
          <text x="340" y="242" text-anchor="middle" font-size="10" fill="#334155">Ties: ${esc(s.tiesTxt)} · Cover: 40 mm · AutoCAD R12 Layered DXF</text>`;
      }
    } else {
      const s = readFootingSpec();
      if (meta) meta.textContent = `Isolated Pad Footing · ${s.B}×${s.B}×${s.D} mm · Pedestal ${s.col}×${s.col} mm · Mesh: ${s.steelTxt}`;
      svg.innerHTML = `<rect width="680" height="260" fill="#fafafa" rx="8"/>
        <text x="165" y="26" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">PLAN VIEW (${s.B}×${s.B} mm)</text>
        <rect x="75" y="42" width="180" height="180" fill="#fff" stroke="#111827" stroke-width="2"/>
        ${Array.from({ length: 7 }, (_, i) => `<line x1="${90 + i * 25}" y1="52" x2="${90 + i * 25}" y2="212" stroke="#b91c1c" stroke-width="1.2"/><line x1="85" y1="${57 + i * 25}" x2="245" y2="${57 + i * 25}" stroke="#b91c1c" stroke-width="1.2"/>`).join('')}
        <rect x="143" y="110" width="44" height="44" fill="#e2e8f0" stroke="#111827" stroke-width="1.8"/>
        <text x="495" y="26" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">SECTION VIEW (D = ${s.D} mm)</text>
        <rect x="375" y="135" width="240" height="70" fill="#fff" stroke="#111827" stroke-width="2"/>
        <rect x="468" y="65" width="54" height="70" fill="#e2e8f0" stroke="#111827" stroke-width="2"/>
        <line x1="388" y1="193" x2="602" y2="193" stroke="#b91c1c" stroke-width="3"/>
        <line x1="477" y1="190" x2="477" y2="75" stroke="#15803d" stroke-width="2"/>
        <line x1="513" y1="190" x2="513" y2="75" stroke="#15803d" stroke-width="2"/>
        <text x="495" y="242" text-anchor="middle" font-size="10" fill="#334155">Bottom Mesh: ${esc(s.steelTxt)} · Cover: 50 mm</text>`;
    }
  }

  /* =========================================================================
   * 3. BRANDED LAB REPORT GENERATOR (PRINT-TO-PDF)
   * ========================================================================= */
  const LAB_EXPERIMENTS = {
    proctor: {
      title: 'Standard Proctor Compaction Test (MDD & OMC)',
      code: 'IS 2720 (Part 7): 1980',
      aim: 'To determine the Optimum Moisture Content (OMC) and Maximum Dry Density (MDD) of the given soil sample.',
      apparatus: 'Standard mould (1000 cc), rammer (2.6 kg, 310 mm drop), weighing balance, moisture tins, oven (105–110°C).',
      chartId: 'proctor-chart',
      formula: 'Bulk Density ρ = (M₂ − M₁) / V   |   Dry Density ρd = ρ / (1 + w/100)   |   ZAV: ρd,zav = G·ρw / (1 + w·G)',
      rows: [
        ['1', '8.0', '1.92', '1.78'],
        ['2', '11.5', '2.08', '1.87'],
        ['3', '14.0', '2.16', '1.89'],
        ['4', '16.5', '2.13', '1.83'],
        ['5', '19.0', '2.06', '1.73'],
      ],
      cols: ['Trial', 'Water Content w (%)', 'Bulk Density (g/cc)', 'Dry Density ρd (g/cc)'],
      result: 'MDD = 1.89 g/cc (18.54 kN/m³) at OMC = 14.0% (typical; updates live from Geotech Lab).',
      viva: [
        ['What is the difference between Standard and Modified Proctor tests?', 'Standard Proctor uses a 2.6 kg rammer with 310 mm drop in 3 layers (25 blows); Modified Proctor uses 4.9 kg rammer with 450 mm drop in 5 layers for heavy pavements/airports.'],
        ['Why does the compaction curve fall after OMC?', 'Beyond OMC, excess water occupies voids and pushes soil particles apart, reducing dry density since water is lighter than soil solids.'],
        ['What is the Zero Air Voids (ZAV) line?', 'A theoretical curve at S = 100% saturation. Real compaction curves always lie strictly below and to the left of the ZAV line.'],
      ],
    },
    directshear: {
      title: 'Direct Shear Test (c – φ Shear Strength Parameters)',
      code: 'IS 2720 (Part 13): 1986',
      aim: 'To determine cohesion (c) and angle of internal friction (φ) of a soil specimen using the Mohr-Coulomb envelope.',
      apparatus: 'Direct shear box (60×60×25 mm), loading frame, proving ring, dial gauges, stopwatch.',
      chartId: 'dshear-chart',
      formula: 'τ = c + σ · tan(φ)   |   Ordinary Least Squares linear fit over (σ, τ) failure pairs.',
      rows: [
        ['1', '50', '41.0'],
        ['2', '100', '72.0'],
        ['3', '150', '101.0'],
      ],
      cols: ['Test No.', 'Normal Stress σ (kPa)', 'Peak Shear Stress τ (kPa)'],
      result: 'Sample fit: Cohesion c ≈ 11.3 kPa, Angle of Internal Friction φ ≈ 31.0° (updates live from Direct Shear Lab).',
      viva: [
        ['What is the main drawback of Direct Shear Test?', 'The failure plane is predetermined horizontally, and drainage conditions cannot be fully controlled compared to a triaxial test.'],
        ['For pure dry sand, what is the cohesion intercept c?', 'c = 0 kPa; the failure envelope passes through the origin.'],
        ['Which shear test is preferred for saturated soft clays?', 'Unconfined Compression Test (UCC) or Undrained Triaxial Test (UU).'],
      ],
    },
    jartest: {
      title: 'Jar Test — Optimum Coagulant (Alum) Dose',
      code: 'IS 3025 (Part 10) / CPHEEO Manual',
      aim: 'To determine the optimum alum dosage required to minimize turbidity in raw water.',
      apparatus: 'Six-jar flocculator, turbidimeter (NTU), 1% alum stock solution, graduated pipettes, pH meter.',
      chartId: 'jar-chart',
      formula: 'Dose (mg/L) = (Volume of 1% alum in mL × 10) / Sample Volume (L)',
      rows: [
        ['1', '10', '28.5'],
        ['2', '20', '12.4'],
        ['3', '30', '4.2'],
        ['4', '40', '2.8'],
        ['5', '50', '5.6'],
      ],
      cols: ['Jar', 'Alum Dose (mg/L)', 'Residual Turbidity (NTU)'],
      result: 'Optimum Alum Dose = 40 mg/L (minimum residual turbidity = 2.8 NTU).',
      viva: [
        ['Why does turbidity increase again after overdose?', 'Excess positive alum ions restabilize colloidal particles with net positive charge, causing charge reversal.'],
        ['What is the ideal pH range for alum coagulation?', 'Between pH 6.0 and 8.0; outside this range, alum floc formation becomes inefficient.'],
        ['What are rapid mixing and flocculation speeds?', 'Rapid mix: ~100–120 rpm for 1–2 min; slow flocculation: ~25–30 rpm for 15–20 min.'],
      ],
    },
    cube: {
      title: 'Compressive Strength of Concrete Cubes',
      code: 'IS 516:1959 & IS 456:2000 Cl. 16',
      aim: 'To determine 7-day / 28-day characteristic compressive strength of hardened concrete cubes (150×150×150 mm).',
      apparatus: 'Compression Testing Machine (CTM, 2000 kN), 150 mm cube moulds, tamping rod, curing tank.',
      chartId: '',
      formula: 'fck = P (N) / A (mm²)   |   A = 150 × 150 = 22,500 mm²   |   Mean strength ≥ fck + 0.825σ or fck + 3 MPa.',
      rows: [
        ['Cube 1', '640', '28.44'],
        ['Cube 2', '662', '29.42'],
        ['Cube 3', '655', '29.11'],
      ],
      cols: ['Sample', 'Failure Load P (kN)', 'Comp. Strength (MPa)'],
      result: 'Mean 28-day strength = 28.99 MPa (M25 concrete PASSES IS 456 Cl. 16.1 acceptance criteria).',
      viva: [
        ['What is the standard loading rate in CTM?', '14 N/mm²/min (approximately 315 kN/min for a 150 mm cube) without shock.'],
        ['Why are cubes tested in saturated surface-dry (SSD) condition?', 'Moisture affects strength; testing immediately after removal from the curing tank keeps results comparable.'],
        ['When is a 3-cube test result declared invalid?', 'When individual variation exceeds ±15% of the average strength.'],
      ],
    },
    bulking: {
      title: 'Bulking of Fine Aggregate (Sand)',
      code: 'IS 2386 (Part 3): 1963',
      aim: 'To determine the percentage bulking of sand at various moisture contents for batch correction.',
      apparatus: '250 mL measuring cylinder, glass rod, weighing balance, beaker.',
      chartId: '',
      formula: 'Bulking (%) = [(h₁ − h₂) / h₂] × 100   where h₁ = damp sand height, h₂ = inundated sand height.',
      rows: [
        ['1', '2', '214', '200', '7.0'],
        ['2', '4', '246', '200', '23.0'],
        ['3', '6', '252', '200', '26.0'],
        ['4', '8', '230', '200', '15.0'],
      ],
      cols: ['Trial', 'Water (%)', 'Damp h₁ (mL)', 'Submerged h₂ (mL)', 'Bulking (%)'],
      result: 'Peak bulking ≈ 26% at 6% moisture content (volume batching must be increased by 26%).',
      viva: [
        ['Why does sand bulk more than coarse aggregate?', 'Fine sand has a much larger specific surface area, so thin surface-tension water films push grains apart significantly.'],
        ['Does bulking affect weight batching?', 'No — weight batching only needs moisture adjustment in water-cement ratio, not volume correction.'],
        ['At what moisture content does bulking become zero?', 'When sand is fully inundated (saturated / flooded with water).'],
      ],
    },
    cement: {
      title: 'Cement Fineness, Consistency & Setting Time',
      code: 'IS 4031 (Parts 1, 4 & 5)',
      aim: 'To check normal consistency (P), initial/final setting times, and sieve fineness of OPC.',
      apparatus: 'Vicat apparatus, 90 µm IS sieve, gauging trowel, stopwatch, balance.',
      chartId: '',
      formula: 'Fineness (%) = (W_retained / W_total) × 100 ≤ 10% (OPC)   |   Water for IST/FST = 0.85 × P.',
      rows: [
        ['Normal Consistency (P)', '30%'],
        ['Initial Setting Time (IST)', '95 min (Min ≥ 30 min)'],
        ['Final Setting Time (FST)', '290 min (Max ≤ 600 min)'],
        ['90 µm Sieve Residue', '4.2% (Max ≤ 10%)'],
      ],
      cols: ['Property Tested', 'Observed Value / IS Limit'],
      result: 'Given OPC sample CONFORMS to IS 269 / IS 12269 setting time and fineness limits.',
      viva: [
        ['Why is gypsum added to cement clinker?', 'About 3–5% gypsum retards the flash setting of C₃A so concrete remains workable during placing.'],
        ['How much water is used for Le Chatelier soundness test?', '0.78 × P (where P is standard consistency).'],
        ['What happens if cement is too coarse?', 'Slow hydration, lower early strength, and increased bleeding.'],
      ],
    },
    atterberg: {
      title: 'Atterberg Limits & Soil Classification',
      code: 'IS 2720 (Part 5) & IS 1498',
      aim: 'To determine Liquid Limit (LL), Plastic Limit (PL), Plasticity Index (PI) and classify fine-grained soil.',
      apparatus: 'Casagrande cup apparatus, grooving tools, glass plate, moisture tins, oven.',
      chartId: '',
      formula: 'PI = LL − PL   |   A-line: PI_A = 0.73 × (LL − 20)   |   Liquidity Index LI = (w − PL) / PI',
      rows: [
        ['Liquid Limit (LL)', '46.0%'],
        ['Plastic Limit (PL)', '22.0%'],
        ['Plasticity Index (PI)', '24.0%'],
        ['A-Line PI (0.73(LL−20))', '18.98%'],
      ],
      cols: ['Index Parameter', 'Value'],
      result: 'Since PI (24%) > A-line (18.98%) and 35 < LL < 50%, soil is classified as CI (Clay of Medium Plasticity).',
      viva: [
        ['How many blows define the Liquid Limit in Casagrande apparatus?', 'Water content corresponding to exactly 25 blows for a 12 mm groove closure.'],
        ['What diameter thread is rolled for Plastic Limit?', '3 mm diameter thread just beginning to crumble.'],
        ['What does a negative Liquidity Index signify?', 'The soil is in a semi-solid or brittle solid state (natural water content < PL).'],
      ],
    },
    cbr: {
      title: 'California Bearing Ratio (CBR) Test',
      code: 'IS 2720 (Part 16) & IRC:37',
      aim: 'To evaluate subgrade strength of road soil by comparing penetration load against crushed stone standard.',
      apparatus: 'CBR mould (150×175 mm), penetration plunger (50 mm dia), loading machine, surcharge weights.',
      chartId: '',
      formula: 'CBR (%) = (P_test / P_std) × 100   |   Std loads: 1370 kg (2.5 mm), 2055 kg (5.0 mm).',
      rows: [
        ['2.5 mm Penetration', '118 kg', '1370 kg', '8.61%'],
        ['5.0 mm Penetration', '165 kg', '2055 kg', '8.03%'],
      ],
      cols: ['Penetration', 'Test Load', 'Std Load', 'CBR (%)'],
      result: 'Design CBR = 8.61% (higher of 2.5 mm value; used in IRC:37 flexible pavement chart).',
      viva: [
        ['What if 5.0 mm CBR exceeds 2.5 mm CBR?', 'Repeat the test on a fresh specimen; if it still exceeds, adopt the 5.0 mm CBR value.'],
        ['Why are soaked CBR samples immersed for 4 days?', 'To simulate the worst monsoon saturation condition of road subgrade.'],
        ['What minimum surcharge weight is placed?', '2.5 kg annular weights (minimum 5 kg equivalent to pavement overburden).'],
      ],
    },
    venturi: {
      title: 'Venturimeter Coefficient of Discharge (Cd)',
      code: 'Fluid Mechanics / Hydraulic Lab',
      aim: 'To calibrate a horizontal venturimeter and determine its coefficient of discharge (Cd).',
      apparatus: 'Venturimeter setup, U-tube differential manometer, collecting tank, stopwatch.',
      chartId: '',
      formula: 'Q_th = [a₁a₂√(2gH)] / √(a₁² − a₂²)   |   Cd = Q_act / Q_th   (typical: 0.95 – 0.98)',
      rows: [
        ['1', '14.0', '0.00215', '0.00222', '0.968'],
        ['2', '21.5', '0.00266', '0.00275', '0.967'],
        ['3', '29.0', '0.00308', '0.00320', '0.963'],
      ],
      cols: ['Run', 'Manometer h (cm)', 'Q_act (m³/s)', 'Q_th (m³/s)', 'Cd'],
      result: 'Average Coefficient of Discharge Cd = 0.966.',
      viva: [
        ['Why is the diverging cone angle smaller than the converging cone?', 'To prevent boundary layer separation and minimize head loss due to eddies (typical diverging angle: 5°–7°).'],
        ['Why is Cd of a venturimeter higher than an orificemeter?', 'Gradual area transition reduces energy loss (orificemeter Cd is ~0.60–0.65).'],
        ['What is the throat-to-pipe diameter ratio?', 'Typically d/D ranges from 0.33 to 0.75 (commonly 0.5).'],
      ],
    },
    bod: {
      title: 'BOD₅ & COD Wastewater Ratio Analysis',
      code: 'IS 3025 (Part 44 & Part 58)',
      aim: 'To determine 5-day Biochemical Oxygen Demand (BOD₅) and assess biodegradability via BOD/COD ratio.',
      apparatus: 'BOD incubator (20°C), 300 mL BOD bottles, DO meter / Winkler titration setup.',
      chartId: '',
      formula: 'BOD₅ = (DO_i − DO_f) × (V_bottle / V_sample)   |   Ultimate BOD L₀ = BOD₅ / (1 − e^(−5k))',
      rows: [
        ['Initial DO (DO_i)', '8.2 mg/L'],
        ['Final DO after 5 days (DO_f)', '4.1 mg/L'],
        ['Dilution Factor (DF)', '50'],
        ['Measured COD', '360 mg/L'],
      ],
      cols: ['Parameter', 'Observed Value'],
      result: 'BOD₅ = 205.0 mg/L · BOD₅/COD = 0.57 (readily biodegradable domestic wastewater).',
      viva: [
        ['Why is BOD incubated specifically at 20°C for 5 days?', '20°C is a standardized reference temperature where ~68% of ultimate carbonaceous BOD is exerted within 5 days.'],
        ['What does a BOD/COD ratio below 0.3 indicate?', 'Mostly non-biodegradable / toxic industrial waste requiring chemical or advanced oxidation treatment.'],
        ['What is the maximum effluent BOD₅ discharge limit in inland surface waters (CPCB)?', '30 mg/L (general discharge standard).'],
      ],
    },
  };

  function generateLabReportPDF() {
    const key = str('lr-exp', 'proctor');
    const exp = LAB_EXPERIMENTS[key] || LAB_EXPERIMENTS.proctor;
    const stuName = str('lr-name', 'Student Name');
    const roll = str('lr-roll', '—');
    const college = str('lr-college', 'Department of Civil Engineering');
    const dept = str('lr-dept', 'B.Tech Civil Engineering');
    const batch = str('lr-batch', '—');
    const dt = str('lr-date', new Date().toISOString().slice(0, 10));

    let chartHtml = '';
    if (exp.chartId) {
      const cv = document.getElementById(exp.chartId);
      if (cv && typeof cv.toDataURL === 'function' && cv.width > 0) {
        try {
          const dataUrl = cv.toDataURL('image/png');
          chartHtml = `<div style="text-align:center;margin:14px 0;padding:10px;border:1px solid #cbd5e1;border-radius:4px;"><img src="${dataUrl}" alt="Lab Graph" style="max-width:92%;max-height:240px;"/><div style="font-size:10px;color:#475569;margin-top:4px;">Graph captured directly from BeamLab Pro live calculator.</div></div>`;
        } catch (e) {}
      }
    }
    if (!chartHtml && exp.rows.length >= 3 && exp.cols.length >= 3) {
      // Clean inline SVG plot fallback
      const pts = exp.rows
        .map((r) => [parseFloat(r[1]), parseFloat(r[r.length - 1])])
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      if (pts.length >= 3) {
        const minX = Math.min(...pts.map((p) => p[0]));
        const maxX = Math.max(...pts.map((p) => p[0]));
        const minY = Math.min(...pts.map((p) => p[1])) * 0.92;
        const maxY = Math.max(...pts.map((p) => p[1])) * 1.05;
        const sx = (x) => 55 + ((x - minX) / Math.max(maxX - minX, 1e-6)) * 410;
        const sy = (y) => 155 - ((y - minY) / Math.max(maxY - minY, 1e-6)) * 125;
        const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ');
        chartHtml = `<div style="text-align:center;margin:12px 0;padding:10px;border:1px solid #cbd5e1;"><svg width="500" height="185" viewBox="0 0 500 185" xmlns="http://www.w3.org/2000/svg">
          <line x1="55" y1="155" x2="465" y2="155" stroke="#111" stroke-width="1.5"/>
          <line x1="55" y1="25" x2="55" y2="155" stroke="#111" stroke-width="1.5"/>
          <path d="${path}" fill="none" stroke="#b45309" stroke-width="2.5"/>
          ${pts.map((p) => `<circle cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="4" fill="#111"/>`).join('')}
          <text x="260" y="177" text-anchor="middle" font-size="10" fill="#333">${esc(exp.cols[1])}</text>
          <text x="20" y="90" text-anchor="middle" font-size="10" fill="#333" transform="rotate(-90 20 90)">${esc(exp.cols[exp.cols.length - 1])}</text>
        </svg></div>`;
      }
    }

    const th = exp.cols.map((c) => `<th>${esc(c)}</th>`).join('');
    const tb = exp.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
    const vivaHtml = exp.viva
      .map(([q, a], i) => `<div style="margin-bottom:8px;"><strong>Q${i + 1}. ${esc(q)}</strong><div style="color:#334155;margin-top:2px;">Ans: ${esc(a)}</div></div>`)
      .join('');

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(exp.title)} — Lab Report</title>
      <style>
        @page { size: A4; margin: 14mm; }
        body { font-family: 'Segoe UI', Arial, sans-serif; color: #111827; font-size: 12px; line-height: 1.45; margin: 0; padding: 14px; }
        .frame { border: 2px solid #111827; padding: 18px 22px; }
        h1 { font-size: 17px; margin: 0 0 2px; text-transform: uppercase; letter-spacing: 0.4px; }
        .sub { font-size: 11px; color: #475569; margin-bottom: 12px; }
        .meta { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px; }
        .meta td { border: 1px solid #94a3b8; padding: 5px 8px; }
        h2 { font-size: 12.5px; text-transform: uppercase; border-bottom: 1.5px solid #111827; padding-bottom: 2px; margin: 14px 0 6px; letter-spacing: 0.3px; }
        table.obs { width: 100%; border-collapse: collapse; font-size: 11.5px; margin: 6px 0 10px; }
        table.obs th, table.obs td { border: 1px solid #64748b; padding: 6px 8px; text-align: center; }
        table.obs th { background: #f1f5f9; }
        .res { border: 1.5px solid #111827; background: #f8fafc; padding: 8px 12px; font-weight: 600; margin: 10px 0; }
        .sigs { display: flex; justify-content: space-between; margin-top: 36px; font-size: 11px; }
        .sigs div { border-top: 1px solid #334155; padding-top: 4px; width: 28%; text-align: center; }
        .no-print { margin-bottom: 12px; text-align: right; }
        @media print { .no-print { display: none; } body { padding: 0; } }
      </style></head><body>
      <div class="no-print"><button onclick="window.print()" style="padding:8px 16px;background:#111827;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer;">Print / Save as PDF</button></div>
      <div class="frame">
        <div style="text-align:center;border-bottom:2px solid #111827;padding-bottom:8px;margin-bottom:12px;">
          <h1>${esc(college)}</h1>
          <div class="sub">${esc(dept)} · Laboratory Record Sheet</div>
          <div style="font-size:14px;font-weight:800;margin-top:4px;">${esc(exp.title)}</div>
          <div style="font-size:10.5px;color:#334155;">Standard Referenced: ${esc(exp.code)}</div>
        </div>
        <table class="meta">
          <tr><td><strong>Student Name:</strong> ${esc(stuName)}</td><td><strong>Roll No.:</strong> ${esc(roll)}</td></tr>
          <tr><td><strong>Batch / Group:</strong> ${esc(batch)}</td><td><strong>Date:</strong> ${esc(dt)}</td></tr>
        </table>
        <h2>1. Aim</h2><p style="margin:0;">${esc(exp.aim)}</p>
        <h2>2. Apparatus &amp; Reference</h2><p style="margin:0;">${esc(exp.apparatus)}</p>
        <h2>3. Observation Table</h2><table class="obs"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>
        ${chartHtml ? `<h2>4. Plot / Graph</h2>${chartHtml}` : ''}
        <h2>${chartHtml ? '5' : '4'}. Formula &amp; Calculation Principle</h2>
        <div style="font-family:Consolas,monospace;font-size:11px;background:#f8fafc;border:1px solid #cbd5e1;padding:7px 10px;">${esc(exp.formula)}</div>
        <h2>${chartHtml ? '6' : '5'}. Result</h2>
        <div class="res">${esc(exp.result)}</div>
        <h2>${chartHtml ? '7' : '6'}. Viva Voce Q&amp;A</h2>
        <div style="font-size:11px;">${vivaHtml}</div>
        <div class="sigs">
          <div>Student Signature</div>
          <div>Lab Instructor</div>
          <div>Head of Department</div>
        </div>
      </div></body></html>`;

    const win = window.open('', '_blank', 'width=860,height=920');
    if (!win) {
      alert('Popup blocked! Please allow popups for BeamLab Pro to print/save your Lab Report PDF.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
  }

  /* =========================================================================
   * 4. UNIVERSITY PYQ BANK & IS CODE SMART REFERENCE
   * ========================================================================= */
  const PYQ_BANK = [
    {
      uni: 'MAKAUT', year: '2024', subject: 'RCC Design', code: 'IS 456:2000 Cl. 38.1', tool: 'analyzer',
      q: 'A simply supported RCC beam of span 6.0 m (300×600 mm, M25, Fe500) carries a service UDL of 20 kN/m and a central point load of 60 kN. Find max SF, BM and required tension steel.',
      ans: 'Vmax = 90.0 kN · Mmax = 180.0 kNm · Ast ≈ 1,315 mm² (Factored Mu = 270 kNm)',
      vals: { 'beam-type': 'ss', 'beam-span': '6', 'beam-width': '300', 'beam-depth': '600', 'beam-fck': '25', 'beam-fy': '500', 'beam-bar-dia': '20' },
    },
    {
      uni: 'AKTU', year: '2023', subject: 'RCC Design', code: 'IS 456:2000 Cl. 39.3', tool: 'column',
      q: 'Design a short axially loaded rectangular column 300×450 mm using M25 concrete and Fe415 steel for a factored load Pu = 1,600 kN.',
      ans: 'Check Pu = 0.4·fck·Ac + 0.67·fy·Asc → Asc ≈ 1,030 mm² (6–16 mm bars).',
      vals: { 'col-shape': 'rect', 'col-b': '300', 'col-d': '450', 'col-pu': '1600', 'col-fck': '25', 'col-fy': '415', 'col-dia': '16' },
    },
    {
      uni: 'VTU', year: '2024', subject: 'RCC Design', code: 'IS 456:2000 Cl. 26.5.3.1(b)', tool: 'column',
      q: 'A circular short RCC column of diameter 400 mm carries a factored axial load of 1,450 kN (M25, Fe500). Determine longitudinal reinforcement (minimum 6 bars) and lateral ties.',
      ans: 'Circular detailing: min 6 bars mandatory; tie spacing ≤ min(400, 16φ, 300) mm.',
      vals: { 'col-shape': 'circ', 'col-b': '400', 'col-d': '400', 'col-pu': '1450', 'col-fck': '25', 'col-fy': '500', 'col-dia': '16' },
    },
    {
      uni: 'MAKAUT', year: '2023', subject: 'RCC Design', code: 'IS 456:2000 Cl. 34', tool: 'footing',
      q: 'Design an isolated square pad footing for a 400×400 mm column carrying a service load of 1,000 kN. Safe bearing capacity of soil (SBC) = 180 kN/m². Use M25 & Fe500.',
      ans: 'Required area ≈ 6.11 m² → Provide 2.5 m × 2.5 m footing, check one-way & punching shear.',
      vals: { 'ft-load': '1000', 'ft-sbc': '180', 'ft-depth': '500', 'ft-col': '400', 'ft-fck': '25', 'ft-fy': '500' },
    },
    {
      uni: 'RGPV', year: '2023', subject: 'RCC Design', code: 'IS 456:2000 Fig. 4', tool: 'slab',
      q: 'Check a one-way simply supported slab of span 3.5 m, thickness 150 mm, M20/Fe415 with live load 3 kN/m² and floor finish 1 kN/m² for flexure and deflection.',
      ans: 'Check Mu against Mu,lim and verify basic l/d × Mf (Fig. 4) ≥ actual l/d.',
      vals: {},
    },
    {
      uni: 'SPPU', year: '2024', subject: 'Structural Analysis', code: 'Direct Stiffness Method', tool: 'dsm',
      q: 'Analyze a single-bay fixed portal frame (6 m × 4 m, M25) carrying 25 kN/m UDL on beam and 30 kN lateral sway load at roof level using DSM.',
      ans: 'Open in 2D Frame & Truss Solver (DSM) → loads exact node/member stiffness matrix & reactions.',
      presetDsm: 'portal_fixed',
    },
    {
      uni: 'Anna University', year: '2023', subject: 'Structural Analysis', code: 'Direct Stiffness Method', tool: 'dsm',
      q: 'Determine the axial forces (tension/compression) in all members of a 12 m span, 4-bay steel Pratt roof truss carrying 40–60–40 kN nodal loads.',
      ans: 'Open in 2D Frame & Truss Solver (DSM) → color-coded Tension (green) & Compression (red).',
      presetDsm: 'truss_pratt',
    },
    {
      uni: 'VTU', year: '2023', subject: 'Structural Analysis', code: 'Direct Stiffness Method', tool: 'dsm',
      q: 'Find support reactions and hogging moment over the central support of a 2-span continuous beam (5 m + 4 m) with 24 kN/m and 18 kN/m UDLs.',
      ans: 'Solves 3×3 global stiffness system with exact equilibrium check ΣFx=0, ΣFy=0, ΣM=0.',
      presetDsm: 'cont_beam',
    },
    {
      uni: 'MAKAUT', year: '2024', subject: 'Concrete Tech', code: 'IS 10262:2019', tool: 'concrete',
      q: 'Proportion an M25 concrete mix (OPC 43, 20 mm aggregate, Zone II sand, 75 mm slump) per IS 10262:2019.',
      ans: 'Target mean strength f′ck = 25 + 1.65×4 = 31.6 MPa; compute batch weights & ratios.',
      vals: {},
    },
    {
      uni: 'AKTU', year: '2024', subject: 'Concrete Tech', code: 'IS 456:2000 Cl. 16', tool: 'concretelab',
      q: 'Verify acceptance criteria of 3 concrete cube tests and apply sand bulking correction per IS 2386 Part 3.',
      ans: 'Check mean ≥ fck + 3 MPa and individual cubes within ±15% of average.',
      vals: {},
    },
    {
      uni: 'Anna University', year: '2024', subject: 'Geotech', code: 'IS 2720 / IS 1498', tool: 'geotech',
      q: 'Classify a soil with LL = 46% and PL = 22% using the IS Plasticity Chart (A-line) and compute Proctor OMC/MDD.',
      ans: 'PI = 24% > A-line (18.98%) → CI (Medium Plasticity Clay).',
      vals: {},
    },
    {
      uni: 'SPPU', year: '2023', subject: 'Geotech', code: 'IS 2911 / Rankine', tool: 'geotech',
      q: 'Determine Rankine active and passive earth pressure coefficients Ka, Kp and pile load capacity in clay.',
      ans: 'Ka = (1−sinφ)/(1+sinφ), Kp = 1/Ka; open Soil & Geotech panel for full calculation.',
      vals: {},
    },
    {
      uni: 'RGPV', year: '2024', subject: 'Hydraulics', code: 'Manning / Weir Formula', tool: 'hydraulics',
      q: 'Find normal discharge through an open channel using Manning’s equation and calibrate Cd for a horizontal Venturimeter.',
      ans: 'Q = (1/n)·A·R^(2/3)·S^(1/2); typical Venturimeter Cd = 0.95–0.98.',
      vals: {},
    },
    {
      uni: 'VTU', year: '2024', subject: 'Highway', code: 'IS 2720 P16 / IRC:37', tool: 'highway',
      q: 'Compute California Bearing Ratio (CBR) from 2.5 mm and 5.0 mm penetration loads and determine flexible pavement grade.',
      ans: 'CBR = (P_test / P_std) × 100 using 1370 kg (2.5 mm) and 2055 kg (5.0 mm).',
      vals: {},
    },
    {
      uni: 'MAKAUT', year: '2023', subject: 'Environmental', code: 'IS 3025 / CPCB', tool: 'environmental',
      q: 'Calculate 5-day BOD₅, ultimate BOD (L₀), and BOD/COD biodegradability ratio for a domestic sewage sample.',
      ans: 'BOD₅ = (DO_i − DO_f) × DF; ratio > 0.5 indicates readily biodegradable sewage.',
      vals: {},
    },
    {
      uni: 'AKTU', year: '2023', subject: 'Estimation', code: 'IS 1200 Part 3 & 12', tool: 'brickwork',
      q: 'Compute brick count, cement bags and sand for a 230 mm thick brick wall with door/window openings per IS 1200 deductions.',
      ans: 'No deduction ≤ 0.1 m² (brickwork) vs ≤ 0.5 m² (plastering Part 12).',
      vals: {},
    },
  ];

  function renderPYQBank() {
    const list = document.getElementById('pyq-list');
    if (!list) return;
    const uniF = str('pyq-uni-filter', 'All');
    const subF = str('pyq-sub-filter', 'All');
    const items = PYQ_BANK.filter((p) => (uniF === 'All' || p.uni === uniF) && (subF === 'All' || p.subject === subF));
    if (!items.length) {
      list.innerHTML = `<div class="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">No questions match that filter. Select "All".</div>`;
      return;
    }
    list.innerHTML = items
      .map(
        (p, idx) => `
      <div class="p-4 rounded-xl bg-white border border-slate-200 hover:border-slate-400 transition flex flex-col gap-2">
        <div class="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
          <span class="px-2 py-0.5 rounded bg-slate-900 text-white">${esc(p.uni)} ${esc(p.year)}</span>
          <span class="px-2 py-0.5 rounded bg-slate-100 text-slate-700">${esc(p.subject)}</span>
          <span class="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">${esc(p.code)}</span>
        </div>
        <p class="text-xs sm:text-[13px] text-slate-800 leading-relaxed font-medium">${esc(p.q)}</p>
        <div class="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5"><strong>Key Hint:</strong> ${esc(p.ans)}</div>
        <div class="flex justify-end pt-1">
          <button type="button" data-pyq-idx="${PYQ_BANK.indexOf(p)}" class="pyq-load-btn px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition">Load into Tool →</button>
        </div>
      </div>`
      )
      .join('');

    list.querySelectorAll('.pyq-load-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = PYQ_BANK[parseInt(btn.getAttribute('data-pyq-idx'), 10)];
        if (!item) return;
        const navBtn = document.querySelector(`.sidebar-btn[data-nav="${item.tool}"]`);
        if (navBtn) navBtn.click();
        setTimeout(() => {
          if (item.presetDsm) {
            const sel = document.getElementById('dsm-preset');
            if (sel) sel.value = item.presetDsm;
            loadDSMPreset(item.presetDsm);
          } else if (item.vals) {
            Object.entries(item.vals).forEach(([id, val]) => {
              const el = document.getElementById(id);
              if (el) {
                el.value = val;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
              }
            });
            if (item.tool === 'analyzer') {
              document.getElementById('analyze-btn')?.click();
            }
          }
          window.scrollTo({ top: 0, behavior: 'smooth' });
          notify(`Loaded ${item.uni} ${item.year} PYQ into ${item.subject} tool`);
        }, 80);
      });
    });
  }

  /* =========================================================================
   * INIT ALL V36 HANDLERS
   * ========================================================================= */
  function initV36() {
    // 1. DSM Frame & Truss Solver
    const dsmPreset = document.getElementById('dsm-preset');
    const dsmSolve = document.getElementById('dsm-solve-btn');
    const dsmDef = document.getElementById('dsm-show-def');
    if (dsmPreset) {
      dsmPreset.addEventListener('change', () => loadDSMPreset(dsmPreset.value));
      loadDSMPreset(dsmPreset.value || 'portal_fixed');
    }
    if (dsmSolve) dsmSolve.addEventListener('click', runDSMFromUI);
    if (dsmDef) dsmDef.addEventListener('change', runDSMFromUI);

    // 2. AutoCAD DXF Detailing Studio + Upgraded Beam DXF button
    let curDxfType = 'beam';
    document.querySelectorAll('[data-dxf-tab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        curDxfType = tab.getAttribute('data-dxf-tab');
        document.querySelectorAll('[data-dxf-tab]').forEach((t) => {
          const active = t === tab;
          t.className = active
            ? 'px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold'
            : 'px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50';
        });
        renderDXFPreview(curDxfType);
      });
    });
    const dxfDlBtn = document.getElementById('dxf-download-btn');
    if (dxfDlBtn) {
      dxfDlBtn.addEventListener('click', () => {
        if (curDxfType === 'beam') {
          const s = readBeamSpec();
          downloadDXF(`beam_${s.b}x${s.D}_detailing.dxf`, buildBeamDXF(s));
        } else if (curDxfType === 'column') {
          const s = readColumnSpec();
          downloadDXF(`column_${s.shape}_${s.b}mm_detailing.dxf`, buildColumnDXF(s));
        } else {
          const s = readFootingSpec();
          downloadDXF(`footing_${s.B}mm_detailing.dxf`, buildFootingDXF(s));
        }
      });
    }
    const dxfRefreshBtn = document.getElementById('dxf-refresh-btn');
    if (dxfRefreshBtn) dxfRefreshBtn.addEventListener('click', () => renderDXFPreview(curDxfType));
    renderDXFPreview('beam');

    // Also upgrade Beam Analyzer's existing export-dxf-btn to output full layered DXF
    const oldBeamDxf = document.getElementById('export-dxf-btn');
    if (oldBeamDxf) {
      const cloned = oldBeamDxf.cloneNode(true);
      oldBeamDxf.parentNode.replaceChild(cloned, oldBeamDxf);
      cloned.addEventListener('click', () => {
        const s = readBeamSpec();
        downloadDXF(`${(s.title || 'beam').replace(/[^a-z0-9]/gi, '_').toLowerCase()}_detailing.dxf`, buildBeamDXF(s));
      });
    }

    // 3. Branded Lab Report PDF Generator
    const lrBtn = document.getElementById('lr-generate-btn');
    if (lrBtn) lrBtn.addEventListener('click', generateLabReportPDF);
    const lrExp = document.getElementById('lr-exp');
    const lrPreview = document.getElementById('lr-exp-preview');
    const updateLrPreview = () => {
      if (!lrExp || !lrPreview) return;
      const e = LAB_EXPERIMENTS[lrExp.value] || LAB_EXPERIMENTS.proctor;
      lrPreview.innerHTML = `<div class="font-bold text-slate-900">${esc(e.title)}</div><div class="text-[11px] text-amber-800 font-semibold mt-0.5">${esc(e.code)}</div><div class="text-xs text-slate-600 mt-1">${esc(e.aim)}</div><div class="text-[11px] text-slate-500 mt-2">Includes: ${e.rows.length} observation rows · Plot/Graph · Formula · Result · <strong>3 Viva Q&amp;As</strong> · Signature Block</div>`;
    };
    if (lrExp) {
      lrExp.addEventListener('change', updateLrPreview);
      updateLrPreview();
    }

    // 4. PYQ Bank & IS Code Smart Reference
    const pyqUni = document.getElementById('pyq-uni-filter');
    const pyqSub = document.getElementById('pyq-sub-filter');
    if (pyqUni) pyqUni.addEventListener('change', renderPYQBank);
    if (pyqSub) pyqSub.addEventListener('change', renderPYQBank);
    renderPYQBank();

    // Update DXF preview whenever user switches into panel-dxf
    document.querySelectorAll('.sidebar-btn[data-nav="dxf"]').forEach((btn) => {
      btn.addEventListener('click', () => setTimeout(() => renderDXFPreview(curDxfType), 60));
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initV36);
  } else {
    initV36();
  }
})();
