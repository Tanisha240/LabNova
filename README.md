# LabNova — Phase 1 Frontend

A responsive SaaS-style frontend prototype for an AI-powered laboratory rental and management platform.

## Included
- Landing page and responsive navigation
- Explore Labs page with working keyword and discipline filters (sample listings)
- How It Works, About, Features, Insurance, Contact and AI assistant preview pages
- Login and registration UI with role selection
- Dashboard preview with switchable Admin, User and Owner views
- Reusable React components and a consistent navy / white / lemon design system

## Requirements
- Node.js 18 or newer (recommended)
- npm

## Run locally
1. Extract the ZIP file.
2. Open the `LabNova_Phase1` folder in VS Code.
3. Open the integrated terminal in that folder.
4. Run:

```bash
npm install
npm run dev
```

5. Open the local URL printed by Vite (usually `http://localhost:5173`).

## Production build
```bash
npm run build
npm run preview
```

## Demo routes
- `/` — Home
- `/explore` — Search and filter sample labs
- `/how-it-works` — Booking process
- `/features` — Feature overview
- `/about` — About LabNova
- `/insurance` — Insurance information
- `/assistant` — AI assistant UI preview
- `/contact` — Demo contact form
- `/login` — Login UI
- `/register` — Registration UI
- `/dashboard` — Dashboard preview (switch between User, Owner and Admin)

## Important Phase 1 scope
This is frontend-only. Authentication, OTP delivery, database storage, live AI, real bookings, payment processing, QR verification, insurance integrations and live analytics are not connected. All laboratory listings, metrics, prices and ratings are illustrative demo content. The contact form displays a local demo confirmation and does not send data.

## Images and fonts
The prototype uses remote Unsplash image URLs and Google Fonts. An internet connection is needed for those remote assets. The application itself does not require a backend.
