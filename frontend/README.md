# Frontend

The admin dashboard of the Muscle Bros.ph Fitness Gym Management System (React 19, Vite 8, Tailwind CSS 4).

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production files in dist/
npm run lint
```

- During development, `/api`, `/profiles` and `/faces` go to the backend on `http://127.0.0.1:8000` (see `vite.config.js`).
- Copy `.env.example` to `.env` when the backend or the camera engine runs on another computer (`VITE_API_BASE_URL`, `VITE_AI_URL`).

| Folder | What is in it |
|---|---|
| `src/pages` | One file per page |
| `src/features` | Members, subscriptions, transactions and attendance |
| `src/components/ui` | Buttons, tables, dialogs and other shared parts |
| `src/hooks`, `src/utils`, `src/context` | Shared logic |
| `public/dataset` | Exercise pictures and their list |
