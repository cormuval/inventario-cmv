// Constantes de autenticacion institucional (Google OAuth).

/** Unico dominio de correo autorizado para iniciar sesion en el sistema. */
export const DOMINIO_INSTITUCIONAL = "cmvalparaiso.cl";

/** Rol con privilegios completos sobre el sistema. */
export const ROL_ADMINISTRADOR = "R01";

/** Rol de supervision acotado a un centro de salud (todas sus bodegas). */
export const ROL_ENCARGADO_CENTRO = "R02";

/** Rol de visualizacion global comunal de solo lectura para Drogueria Central. */
export const ROL_VISUALIZADOR_DROGUERIA = "R08";

export const ROLES_OPERAN_ENTRADA = ["R01", "R03", "R06", "R07"] as const;
export const ROLES_OPERAN_SALIDA = ["R01", "R03", "R07"] as const;

/** Roles que arman, finalizan y anulan pedidos de aseo de su centro. El resto solo los consulta. */
export const ROLES_GESTIONAN_PEDIDOS = ["R01", "R02", "R03"] as const;

/** Ruta del formulario de inicio de sesion. */
export const RUTA_LOGIN = "/auth/login";

/** Ruta a la que se redirige una sesion valida. */
export const RUTA_INICIO = "/";

/** Rutas accesibles sin sesion iniciada. */
export const RUTAS_PUBLICAS = [RUTA_LOGIN] as const;

/** Duracion maxima de la sesion, en segundos (8 horas). */
export const DURACION_SESION_SEGUNDOS = 60 * 60 * 8;

/** Margen criptografico para que el cliente confirme el cierre sin ampliar el plazo de negocio. */
export const VENTANA_TECNICA_CIERRE_SEGUNDOS = 5 * 60;

/** Tiempo de inactividad significativa permitido antes de cerrar la sesión. */
export const INACTIVIDAD_SESION_SEGUNDOS = 1_800;

/** Tiempo restante a partir del cual se muestra el aviso de inactividad. */
export const AVISO_INACTIVIDAD_SEGUNDOS = 300;

/** Tiempo restante a partir del cual el aviso de inactividad es urgente. */
export const AVISO_URGENTE_SEGUNDOS = 60;

/** Intervalo mínimo entre renovaciones persistentes de actividad. */
export const INTERVALO_REGISTRO_ACTIVIDAD_SEGUNDOS = 60;

/** Códigos allow-list para redirigir al login después del cierre de sesión. */
export const CODIGO_CIERRE_SESION = {
    INACTIVIDAD: "sesion_inactividad",
    DURACION_MAXIMA: "sesion_duracion_maxima",
    INVALIDA: "sesion_invalida"
} as const;

export type CodigoCierreSesion = (typeof CODIGO_CIERRE_SESION)[keyof typeof CODIGO_CIERRE_SESION];

/** Motivos por los que se rechaza un inicio de sesion. */
export const MOTIVO_RECHAZO = {
    DOMINIO: "dominio_no_autorizado",
    NO_REGISTRADO: "usuario_no_registrado",
    INACTIVO: "usuario_inactivo",
    CORREO_NO_VERIFICADO: "correo_no_verificado",
    PROVEEDOR: "proveedor_no_soportado"
} as const;

export type MotivoRechazo = (typeof MOTIVO_RECHAZO)[keyof typeof MOTIVO_RECHAZO];

/** Mensajes mostrados en el formulario de login para cada motivo de rechazo. */
export const MENSAJE_RECHAZO: Record<MotivoRechazo, string> = {
    [MOTIVO_RECHAZO.DOMINIO]: `Solo se permiten cuentas del dominio @${DOMINIO_INSTITUCIONAL}. Las cuentas personales (por ejemplo @gmail.com) no tienen acceso.`,
    [MOTIVO_RECHAZO.NO_REGISTRADO]: "Tu correo institucional no esta registrado como funcionario. Solicita al administrador que te habilite.",
    [MOTIVO_RECHAZO.INACTIVO]: "Tu cuenta de funcionario esta inactiva. Contacta al administrador del sistema.",
    [MOTIVO_RECHAZO.CORREO_NO_VERIFICADO]: "Google no confirmo la verificacion de tu correo institucional.",
    [MOTIVO_RECHAZO.PROVEEDOR]: "El unico metodo de acceso habilitado es Google."
};
