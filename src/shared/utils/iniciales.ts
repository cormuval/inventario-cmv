export function obtenerIniciales(nombreCompleto: string): string {
    return nombreCompleto
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((parte) => parte.charAt(0).toUpperCase())
        .join("");
}
