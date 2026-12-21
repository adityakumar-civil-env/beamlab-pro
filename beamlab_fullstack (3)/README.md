# BeamLab Pro

**Full-Stack Civil & Structural Engineering Calculator Workbench**

Live demo: [https://beamlab-pro.onrender.com](https://beamlab-pro.onrender.com)

## Features (27 Tools • 25 SEO Routes)
- **Structural Analysis:** Simply Supported & Cantilever Beams with Point Loads, UDLs, UVLs, Self-Weight toggle, live SVG SFD/BMD & deflection diagrams, plus Continuous Beam/Slab analysis (Tables 12 & 13).
- **RCC Design (IS 456:2000):** 1-Way & 2-Way Slabs (Table 26 + torsion mesh), Staircase, Rectangular & Circular Columns (slenderness & `emin`), Square & Rectangular Footings (auto-depth shear loop + `Ld` check), LSM/WSM Beams, Shear Design (Cl. 40), and Bond/Anchorage.
- **Steel Design (IS 800:2007):** ISMB/ISMC/ISA section lookup, Bolted/HSFG/Fillet Weld connections (`kb` per Cl. 10.3.4), Eccentric Brackets, Tension Members (`Tdg/Tdn/Tdb`), Laced Columns, Slab Base, and Beams (Web Shear + LTB Cl. 8.2.2).
- **Seismic & Wind Loads:** IS 1893:2016 (`Sa/g`, `Ta`, `VB`, storey-wise `Qi` table) and IS 875 (Part 3) (`k1/k2/k3/k4`, design wind force `F`).
- **Concrete Tech Lab:** Sieve Analysis & FM with all 6 IS 383 Table 9 zones + live SVG grading curve, Aggregate Tests, Workability, Strength/NDT (Rebound Hammer, UPV), and 7-step IS 10262:2019 Mix Design.
- **Estimation & BOQ:** Single-storey BOQ, Road, Underground RCC Reservoir, Surface Drain, Septic Tank, BBS Steel Schedule, Brickwork IS 1200 deduction rules, and CPWD-style Rate Analysis.
- **Core Civil Subjects (5 New Modules):** Soil & Geotech Studio (`/geotech-lab`, IS 6403 Terzaghi, 3-phase diagram, permeability), Surveying & Levelling Book (`/surveying-studio`, HI/Rise-Fall + circular curve), Hydraulics (`/hydraulics-studio`, Manning’s channel flow), Highway Design (`/highway-studio`, IRC:73 SSD/OSD/superelevation), and Environmental Lab (`/environmental-lab`, population forecast, BOD₅ & water demand) — each with step-by-step derivations & explicit assumptions.
- **AI Photo-to-Solution Solver (`/ai-photo-solver`):** Upload or capture a photo of any Civil Engineering numerical problem to generate a 6-part exam-ready solution via server-side Gemini Vision (`GEMINI_API_KEY`).
- **Admin Analytics Dashboard (`/admin`):** Real-time visits, unique hashed visitors, login logs, 7-day SVG chart, top pages, user role switcher, newsletter CSV export & JSON backup.
- **Platform Features:** Flask + PostgreSQL/SQLite backend, Google OAuth, SendGrid Email OTP password reset, read-only Demo Login, Privacy & Terms pages, Newsletter subscriptions (`/api/subscribe`), Cloud-Synced Tool Snapshots (`/api/snapshots`), PDF/CSV/JSON exports, and Offline PWA support.

## Tech Stack
- **Backend:** Python 3, Flask, Gunicorn, PostgreSQL (prod) / SQLite (local)
- **Frontend:** HTML5, Tailwind CSS, Vanilla JavaScript, Inline SVG Diagrams, Service Worker (PWA)
- **Deployment:** Render Web Service + Managed PostgreSQL

## Local Setup (Windows)
```powershell
python -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
copy .env.example .env
python app.py
```

Run tests:
```powershell
python -m pip install -r requirements-dev.txt
python -m pytest
```

## Notes for Public Screenshots
When adding UI screenshots to this repository, remember to blur or mask any personal email addresses or API keys.

## Contact
- **Developer:** Aditya Kumar (B.Tech Civil & Environmental Engineering, West Bengal, India)
- **LinkedIn:** [aditya-kumar-757893339](https://www.linkedin.com/in/aditya-kumar-757893339)
- **Support:** `beamlabpro.supports@gmail.com`

---
Design standards referenced: IS 456:2000, IS 1893:2016, IS 875 (Part 3), IS 10262:2019.
