/**
 * Variables de campaña que se siembran (APP_SEED=true) si no existe otra con el mismo nombre: todos los datos del
 * servicio que guarda cada destinatario y, desde el servicio, los de su cliente. Sirven en cualquier {{n}}.
 * `origin_field` se lee de `data.service` del destinatario (ver `snapshot` en audience.service.ts).
 */
export interface CampaignVariableSeed {
  name: string;
  /** Por defecto `service`. */
  origin_type?: 'service' | 'request' | 'build' | 'transaction' | 'installation' | 'ticket' | 'work';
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
  // Última factura no anulada del servicio (ms-build). Valores ya con formato: "$50.000", "10/12/2026".
  { name: 'factura_numero', origin_type: 'build', origin_field: 'id', default_value: null, description: 'Número de la última factura del servicio' },
  { name: 'factura_numero_electronico', origin_type: 'build', origin_field: 'electronic_number', default_value: null, description: 'Número de la factura electrónica (si se emitió)' },
  { name: 'factura_fecha', origin_type: 'build', origin_field: 'date', default_value: null, description: 'Fecha de la última factura (DD/MM/AAAA)' },
  { name: 'factura_mes', origin_type: 'build', origin_field: 'month', default_value: null, description: 'Mes facturado, p. ej. "diciembre de 2026"' },
  { name: 'factura_valor', origin_type: 'build', origin_field: 'value', default_value: null, description: 'Lo pagado por este servicio en la última factura ($50.000)' },
  { name: 'factura_total', origin_type: 'build', origin_field: 'total', default_value: null, description: 'Total de la última factura, con los demás servicios que incluya' },
  { name: 'factura_estado', origin_type: 'build', origin_field: 'status', default_value: null, description: 'Estado de la última factura' },
  { name: 'factura_metodo_pago', origin_type: 'build', origin_field: 'method', default_value: null, description: 'Método de pago de la última factura' },
  // Última transacción PSE del servicio en cualquier estado (ms-pse). Sin datos del pagador.
  { name: 'transaccion_referencia', origin_type: 'transaction', origin_field: 'reference', default_value: null, description: 'Número de ticket de la última transacción' },
  { name: 'transaccion_cus', origin_type: 'transaction', origin_field: 'cus', default_value: null, description: 'CUS (código de trazabilidad) del banco' },
  { name: 'transaccion_estado', origin_type: 'transaction', origin_field: 'status', default_value: null, description: 'Estado: Pendiente, Aprobada, Rechazada, Fallida o Cancelada' },
  { name: 'transaccion_valor', origin_type: 'transaction', origin_field: 'value', default_value: null, description: 'Total de la transacción ($50.000)' },
  { name: 'transaccion_valor_servicio', origin_type: 'transaction', origin_field: 'service_value', default_value: null, description: 'Lo de este servicio en la transacción' },
  { name: 'transaccion_banco', origin_type: 'transaction', origin_field: 'bank', default_value: null, description: 'Banco con que se pagó' },
  { name: 'transaccion_fecha', origin_type: 'transaction', origin_field: 'date', default_value: null, description: 'Fecha de la transacción (DD/MM/AAAA)' },
  { name: 'transaccion_factura', origin_type: 'transaction', origin_field: 'build_id', default_value: null, description: 'Número de la factura que generó la transacción' },
  { name: 'transaccion_pagador', origin_type: 'transaction', origin_field: 'payer_name', default_value: null, description: 'Nombre de quien realizó la última transacción' },
  { name: 'transaccion_pagador_documento', origin_type: 'transaction', origin_field: 'payer_identification', default_value: null, description: 'Documento de quien realizó la última transacción' },
  // Última instalación del cliente (por cédula), último ticket y última tarea del servicio, en cualquier estado.
  { name: 'instalacion_nombre', origin_type: 'installation', origin_field: 'full_name', default_value: 'cliente', description: 'Nombre del cliente registrado en su última instalación' },
  { name: 'instalacion_numero', origin_type: 'installation', origin_field: 'id', default_value: null, description: 'Número de la última instalación del cliente' },
  { name: 'instalacion_estado', origin_type: 'installation', origin_field: 'status', default_value: null, description: 'Estado de la última instalación del cliente' },
  { name: 'instalacion_fecha', origin_type: 'installation', origin_field: 'date', default_value: null, description: 'Fecha programada de la última instalación del cliente' },
  { name: 'instalacion_hora', origin_type: 'installation', origin_field: 'time', default_value: null, description: 'Hora programada de la última instalación del cliente' },
  { name: 'instalacion_tecnico', origin_type: 'installation', origin_field: 'technician', default_value: null, description: 'Técnico de la última instalación del cliente' },
  { name: 'instalacion_auxiliar', origin_type: 'installation', origin_field: 'assistant', default_value: null, description: 'Auxiliar de la última instalación del cliente' },
  { name: 'instalacion_direccion', origin_type: 'installation', origin_field: 'address', default_value: null, description: 'Dirección de la última instalación del cliente' },
  { name: 'instalacion_complemento', origin_type: 'installation', origin_field: 'address_complement', default_value: null, description: 'Complemento de la dirección de la última instalación del cliente' },
  { name: 'instalacion_fecha_documentos', origin_type: 'installation', origin_field: 'files_date', default_value: null, description: 'Fecha de documentos de la última instalación del cliente' },
  { name: 'instalacion_creada', origin_type: 'installation', origin_field: 'created', default_value: null, description: 'Fecha de creación de la última instalación del cliente' },
  { name: 'ticket_numero', origin_type: 'ticket', origin_field: 'id', default_value: null, description: 'Número del último ticket del servicio' },
  { name: 'ticket_tipo', origin_type: 'ticket', origin_field: 'type', default_value: null, description: 'Tipo del último ticket del servicio' },
  { name: 'ticket_estado', origin_type: 'ticket', origin_field: 'status', default_value: null, description: 'Estado del último ticket del servicio' },
  { name: 'ticket_fecha', origin_type: 'ticket', origin_field: 'date', default_value: null, description: 'Fecha programada del último ticket del servicio' },
  { name: 'ticket_hora', origin_type: 'ticket', origin_field: 'time', default_value: null, description: 'Hora programada del último ticket del servicio' },
  { name: 'ticket_tecnico', origin_type: 'ticket', origin_field: 'technician', default_value: null, description: 'Técnico del último ticket del servicio' },
  { name: 'ticket_auxiliar', origin_type: 'ticket', origin_field: 'assistant', default_value: null, description: 'Auxiliar del último ticket del servicio' },
  { name: 'ticket_fecha_fin', origin_type: 'ticket', origin_field: 'end_date', default_value: null, description: 'Fecha de finalización del último ticket del servicio' },
  { name: 'ticket_creado', origin_type: 'ticket', origin_field: 'created', default_value: null, description: 'Fecha de creación del último ticket del servicio' },
  { name: 'tarea_numero', origin_type: 'work', origin_field: 'id', default_value: null, description: 'Número de la última tarea del servicio' },
  { name: 'tarea_tipo', origin_type: 'work', origin_field: 'type', default_value: null, description: 'Tipo de la última tarea del servicio' },
  { name: 'tarea_estado', origin_type: 'work', origin_field: 'status', default_value: null, description: 'Estado de la última tarea del servicio' },
  { name: 'tarea_fecha', origin_type: 'work', origin_field: 'date', default_value: null, description: 'Fecha programada de la última tarea del servicio' },
  { name: 'tarea_hora', origin_type: 'work', origin_field: 'time', default_value: null, description: 'Hora programada de la última tarea del servicio' },
  { name: 'tarea_tecnico', origin_type: 'work', origin_field: 'technician', default_value: null, description: 'Técnico de la última tarea del servicio' },
  { name: 'tarea_auxiliar', origin_type: 'work', origin_field: 'assistant', default_value: null, description: 'Auxiliar de la última tarea del servicio' },
  { name: 'tarea_fecha_fin', origin_type: 'work', origin_field: 'end_date', default_value: null, description: 'Fecha de finalización de la última tarea del servicio' },
  { name: 'tarea_creada', origin_type: 'work', origin_field: 'created', default_value: null, description: 'Fecha de creación de la última tarea del servicio' },
  // Las manda ms-pse con el comprobante de un pago PSE (plantilla comprobante_pago), por nombre (values).
  { name: 'comprobante_nombre', origin_type: 'request', origin_field: 'payer_name', default_value: 'Ana María Pérez', description: 'Nombre de quien realizó la transacción PSE (lo envía ms-pse)' },
  { name: 'comprobante_identificacion', origin_type: 'request', origin_field: 'identification', default_value: 'CC 1001234567', description: 'Documento de quien realizó la transacción PSE' },
  { name: 'comprobante_estado', origin_type: 'request', origin_field: 'status', default_value: 'Aprobada', description: 'Estado de la transacción: Aprobada o Rechazada' },
  { name: 'comprobante_valor', origin_type: 'request', origin_field: 'value', default_value: '$50.000', description: 'Valor de la transacción' },
  { name: 'comprobante_cus', origin_type: 'request', origin_field: 'cus', default_value: '123456789', description: 'CUS del banco (o el ticket si no hay CUS)' },
  { name: 'comprobante_referencia', origin_type: 'request', origin_field: 'reference', default_value: '1797612892556', description: 'Número de ticket de la transacción' },
  { name: 'comprobante_banco', origin_type: 'request', origin_field: 'bank', default_value: 'Bancolombia', description: 'Banco con que se pagó' },
  { name: 'comprobante_fecha', origin_type: 'request', origin_field: 'date', default_value: '18/12/2026 10:30 AM', description: 'Fecha y hora del pago' },
  // Las manda ms-pse con el comprobante de un pago de factura por ComboPay (plantilla comprobante_pago_combopay).
  { name: 'combopay_nombre', origin_type: 'request', origin_field: 'payer_name', default_value: 'Ana María Pérez', description: 'Nombre de quien pagó por ComboPay (lo envía ms-pse)' },
  { name: 'combopay_identificacion', origin_type: 'request', origin_field: 'identification', default_value: 'CC 1001234567', description: 'Documento de quien pagó por ComboPay' },
  { name: 'combopay_valor', origin_type: 'request', origin_field: 'value', default_value: '$50.000', description: 'Valor pagado por ComboPay' },
  { name: 'combopay_cus', origin_type: 'request', origin_field: 'cus', default_value: '123456789', description: 'CUS del pago en ComboPay' },
  { name: 'combopay_factura', origin_type: 'request', origin_field: 'invoice_number', default_value: '2026DEC-16-123456-900', description: 'Número de la factura de ComboPay que se pagó' },
  { name: 'combopay_factura_sistema', origin_type: 'request', origin_field: 'build_ids', default_value: '#1520', description: 'Factura(s) creadas en el sistema con el pago, p. ej. "#1520, #1521"' },
  { name: 'combopay_medio', origin_type: 'request', origin_field: 'payment_method', default_value: 'PSE', description: 'Medio con que se pagó en ComboPay (PSE, Nequi, tarjeta...)' },
  { name: 'combopay_fecha', origin_type: 'request', origin_field: 'date', default_value: '18/12/2026 10:30 AM', description: 'Fecha y hora del pago' },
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
