# Workspace instructions

- Use React, TypeScript, Vite, Supabase, and Render conventions for this workspace.
- Keep the public client gateway at `/` and the admin dashboard at `/admin`.
- Do not expose service-role keys or bypass Supabase row-level security in frontend code.
- Store uploaded valid IDs and selfies in the private `loan-documents` Supabase bucket.
- Keep financial calculations explicit and use fixed decimal handling for persisted monetary values.
- Preserve the existing restrained green and cream visual system unless the user requests a redesign.
- Run `npm.cmd run build` after implementation changes.
