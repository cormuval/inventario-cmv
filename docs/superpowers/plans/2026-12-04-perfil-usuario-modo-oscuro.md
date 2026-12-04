# Perfil de usuario y modo oscuro Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mover el perfil del funcionario al encabezado y añadir temas claro, oscuro y sistema con componentes shadcn.

**Architecture:** El layout de servidor entregará la foto de Google junto al perfil existente. Componentes cliente enfocados resolverán el proveedor de tema, el avatar, el desplegable y el selector; el shell solo compondrá navegación y encabezado.

**Tech Stack:** Next.js 15, React 19, TypeScript, Tailwind CSS, shadcn/Radix UI, next-themes, Vitest y Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-04-perfil-usuario-modo-oscuro-design.md`

## Global Constraints

- Mantener TypeScript estricto, textos en español e indentación de cuatro espacios.
- Usar Server Action existente para cerrar sesión y no agregar consultas de base de datos por la foto.
- Preservar navegación, notificaciones y permisos.
- Aplicar TDD a todo comportamiento nuevo.
- El perfil debe ser accesible y adaptable a escritorio/celular.

## Review Focus

- URL de fotografía ausente o fallida: debe quedar visible el respaldo de iniciales (Task 2).
- Nombre vacío o con espacios: las iniciales no deben producir texto inválido (Task 2).
- Lista de bodegas vacía o extensa: debe mostrar estado vacío y limitar altura (Task 3).
- Tema sin hidratar: no debe mostrar una selección falsa ni generar estructura divergente (Task 1).
- Encabezado estrecho: el nombre debe ocultarse sin perder el activador accesible (Task 3).

---

### Task 1: Infraestructura de temas shadcn

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `src/shared/components/theme/theme-provider.tsx`
- Create: `src/shared/components/theme/theme-selector.tsx`
- Modify: `src/app/layout.tsx`
- Modify: `src/app/globals.css`
- Test: `src/__tests__/theme-selector.test.tsx`

**Interfaces:**
- Produces: `ThemeProvider`, `ThemeSelector` y variables `.dark` para consumo global.

- [ ] Escribir pruebas que cambien a `light`, `dark` y `system`, y que no marquen una opción antes de hidratar.
- [ ] Ejecutar la prueba y verificar que falla porque los componentes no existen.
- [ ] Instalar `next-themes` y crear proveedor/selector mínimos.
- [ ] Integrar el proveedor y el toaster temático en el layout raíz; agregar tokens `.dark`.
- [ ] Ejecutar la prueba y verificar que pasa.

### Task 2: Avatar y datos de fotografía

**Files:**
- Create: `src/shared/components/ui/avatar.tsx`
- Create: `src/shared/utils/iniciales.ts`
- Modify: `src/shared/lib/auth.ts`
- Modify: `src/shared/components/layout/app-layout.tsx`
- Test: `src/__tests__/perfil-usuario.test.tsx`

**Interfaces:**
- Produces: `obtenerIniciales(nombreCompleto: string): string` y `LayoutUserProfile.imagen: string | null`.
- Consumes: imagen de `session.user.image` sin persistencia ni consulta extra.

- [ ] Escribir pruebas para iniciales normales, espacios y nombre vacío, además de avatar con imagen y respaldo.
- [ ] Ejecutarlas y verificar el fallo esperado.
- [ ] Implementar utilidad, componente Avatar shadcn y propagación de `imagen` desde la sesión.
- [ ] Ejecutar las pruebas y verificar que pasan.

### Task 3: Menú de perfil adaptable

**Files:**
- Create: `src/shared/components/ui/dropdown-menu.tsx`
- Create: `src/shared/components/layout/user-profile-menu.tsx`
- Modify: `src/shared/components/layout/app-sidebar-shell.tsx`
- Modify: existing shell tests using `LayoutUserProfile`
- Test: `src/__tests__/perfil-usuario.test.tsx`

**Interfaces:**
- Consumes: `LayoutUserProfile`, `ThemeSelector`, `Avatar` y `cerrarSesion`.
- Produces: activador adaptable y desplegable con identidad, asignaciones, tema y cierre de sesión.

- [ ] Escribir pruebas del contenido, estado sin bodegas, cierre de sesión, foto/respaldo y clases adaptables.
- [ ] Ejecutarlas y verificar el fallo esperado.
- [ ] Instalar primitivas Radix requeridas y crear componentes shadcn.
- [ ] Implementar `UserProfileMenu`, integrarlo al encabezado y retirar tarjeta/botón duplicados.
- [ ] Actualizar fixtures de perfil con `imagen` y ejecutar pruebas afectadas hasta dejarlas verdes.

### Task 4: Compatibilidad visual clara y oscura

**Files:**
- Modify: `src/shared/components/layout/app-sidebar-shell.tsx`
- Modify: `src/shared/components/layout/user-profile-menu.tsx`
- Modify: any directly affected shared layout components

**Interfaces:**
- Consumes: tokens globales de Task 1.
- Produces: shell legible en claro y oscuro sin cambiar la identidad teal.

- [ ] Sustituir colores claros rígidos por tokens semánticos y variantes oscuras.
- [ ] Ejecutar pruebas del layout, lint y build.
- [ ] Inspeccionar visualmente escritorio/celular en temas claro y oscuro y corregir solo defectos del alcance.

### Task 5: Verificación integral

**Files:**
- Modify: tests only if a verified defect requires a regression test first

**Interfaces:**
- Consumes: Tasks 1–4 completas.
- Produces: evidencia de suite, lint, build y revisión final.

- [ ] Ejecutar `npm test`, `npm run lint` y `npm run build` y leer sus salidas completas.
- [ ] Revisar el diff contra cada requisito de la especificación.
- [ ] Obtener una revisión independiente del cambio completo y resolver hallazgos importantes con ciclo RED→GREEN.
