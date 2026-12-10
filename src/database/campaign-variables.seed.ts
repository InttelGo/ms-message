/**
 * Variables de campaña que se siembran (APP_SEED=true) si no existe otra con el mismo nombre: todos los datos del
 * servicio que guarda cada destinatario y, desde el servicio, los de su cliente. Sirven en cualquier {{n}}.
 * `origin_field` se lee de `data.service` del destinatario (ver `snapshot` en audience.service.ts).
 */
export interface CampaignVariableSeed {
  name: string;
  /** Por defecto `service`. */
  origin_type?: 'service' | 'request';
  origin_field: string;
  default_value: string | null;
  description: string;
}

export const CAMPAIGN_VARIABLES: CampaignVariableSeed[] = [
  { name: 'cliente_nombre', origin_field: 'client.full_name', default_value: 'cliente', description: 'Nombre completo del cliente del servicio' },
  { name: 'cliente_identificacion', origin_field: 'client.identification', default_value: null, description: 'Identificación del cliente del servicio' },
  { name: 'servicio_id', origin_field: 'id', default_value: null, description: 'Id interno del servicio' },
  { name: 'servicio_codigo', origin_field: 'code', default_value: null, description: 'Código de cuenta (puerto + prefijo del barrio + número), p. ej. 1C0050' },
  { name: 'servicio_numero', origin_field: 'account_number', default_value: null, description: 'Número del servicio' },
  { name: 'servicio_direccion', origin_field: 'address', default_value: null, description: 'Dirección del servicio' },
  { name: 'servicio_complemento', origin_field: 'complement', default_value: null, description: 'Complemento de la dirección' },
  { name: 'servicio_barrio', origin_field: 'neighborhood', default_value: null, description: 'Barrio del servicio' },
  { name: 'servicio_mac', origin_field: 'mac', default_value: null, description: 'MAC del equipo' },
  { name: 'servicio_fecha_instalacion', origin_field: 'installation_at', default_value: null, description: 'Fecha de instalación (AAAA-MM-DD)' },
  { name: 'servicio_estado', origin_field: 'status', default_value: null, description: 'Estado del servicio' },
  { name: 'servicio_tipo', origin_field: 'type', default_value: null, description: 'Tipo de servicio' },
  { name: 'servicio_plan_megas', origin_field: 'plan.megas', default_value: null, description: 'Megas del plan' },
  { name: 'servicio_plan_tipo', origin_field: 'plan.type', default_value: null, description: 'Tipo de plan' },
  // Las manda ms-verification al enviar el enlace (plantilla verificacion_identidad_v2): {{1}} y {{2}} del mensaje y el
  // botón URL. No sirven en campañas: el valor por defecto es solo el ejemplo que ve Meta al revisar la plantilla.
  {
    name: 'verificacion_nombre',
    origin_type: 'request',
    origin_field: 'name',
    default_value: 'Ana María Pérez',
    description: 'Nombre de quien firma: titular del formato o cliente de la venta (lo envía ms-verification)',
  },
  {
    name: 'verificacion_titulo',
    origin_type: 'request',
    origin_field: 'title',
    default_value: 'CAMBIO DE PLAN',
    description: 'Qué se firma: título del formato o "Venta #N" (lo envía ms-verification)',
  },
  {
    name: 'verificacion_token',
    origin_type: 'request',
    origin_field: 'token',
    default_value: 'mowAuWODnzHPuRR3AeH-qxxE74ALLPNyeMd2qz0K4BM',
    description: 'Token del enlace de verificación de identidad (lo envía ms-verification)',
  },
  // Las manda ms-installation al enviar el contrato firmado (plantilla contrato_venta).
  {
    name: 'contrato_nombre',
    origin_type: 'request',
    origin_field: 'name',
    default_value: 'Ana María Pérez',
    description: 'Nombre del cliente de la venta (lo envía ms-installation con el contrato)',
  },
  {
    name: 'contrato_titulo',
    origin_type: 'request',
    origin_field: 'title',
    default_value: 'la venta #120',
    description: 'Qué contrato se envía, p. ej. "la venta #120" (lo envía ms-installation)',
  },
];
