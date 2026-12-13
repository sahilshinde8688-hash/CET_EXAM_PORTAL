# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## CET Nova portal

Student navigation includes a dedicated Practice & Papers hub at `/practice-papers`. It links to the existing full-length, subject-wise, chapter-wise, and previous-year test categories, along with the custom-practice builder.

The Academic Integrity module at `/integrity` supports descriptive-answer
submissions, text/PDF similarity checks, teacher-approved references, scoped
human review, and student review requests. It does not attempt to determine AI
authorship. Apply the matching Supabase migration and deploy the API and
scheduler changes before enabling the page in production.

Run the frontend checks from this directory:

```sh
npm test
npm run typecheck
npm run lint
npm run build
```
