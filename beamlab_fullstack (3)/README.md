# BeamLab Pro — Full-Stack Civil Engineering Portal

Production-ready Flask app with **SQLite / PostgreSQL dual database**, **Real Email OTP Password Reset (SMTP / SendGrid)**, **Google Sign-In OAuth**, **Role-Based Team Collaboration (`admin`, `engineer`, `viewer`)**, **Shared Designs**, **IP Rate Limiting**, and **Automated Backups**.

## 1. Run Locally (Windows VS Code)
```powershell
python -m pip install -r requirements.txt
copy .env.example .env
python app.py
```
Open **http://127.0.0.1:5000** in your browser.
- First registered account automatically becomes **`admin`** (can manage roles and download full JSON backups).
- Local daily backups save automatically inside `backups/beamlab_YYYY-MM-DD.db`.

## 2. Enable Real Email OTP Reset
Open `.env` and fill **either**:
- **Gmail SMTP:** Create a Google App Password → set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USER=your@gmail.com`, `SMTP_PASSWORD=your-16-char-app-password`.
- **SendGrid:** Set `SENDGRID_API_KEY=SG.xxx` and `SMTP_FROM=verified@yourdomain.com`.

## 3. Enable Real Google Sign-In
1. Go to [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials).
2. Create an **OAuth 2.0 Client ID** (Web application).
3. Add Authorized JavaScript origins: `http://127.0.0.1:5000` (and your Render URL).
4. Paste the Client ID into `GOOGLE_CLIENT_ID=` inside `.env` (or Render Environment Variables).

## 4. Deploy Online for Free (Render + PostgreSQL)
1. Push this folder to a **GitHub** repo (do **not** commit `.env`).
2. On [Render.com](https://render.com), click **New → Blueprint** and select your repo.
3. `render.yaml` automatically provisions the web service, free **PostgreSQL database**, `DATABASE_URL`, and `SECRET_KEY`.
4. Add your `GOOGLE_CLIENT_ID` and SMTP/SendGrid keys under **Environment**.
