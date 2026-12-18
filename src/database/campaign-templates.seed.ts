/**
 * Plantillas de WhatsApp que hay hoy en la base (colección campaign_templates).
 *
 * Las variables van por nombre (campaign_variables, ver campaign-variables.seed.ts) y la siembra las cambia por sus
 * ids. No se guarda meta_template_id: cada cuenta de WhatsApp (WABA) tiene sus propios ids. En una cuenta nueva:
 * - verificacion_identidad_v2, contrato_venta, comprobante_pago y comprobante_pago_combopay quedan LOCAL: se manda a revisión con "Enviar a Meta" en Campañas → Plantillas.
 * - hello_world es la plantilla de ejemplo que Meta crea en toda cuenta: "Sincronizar" trae su id.
 * "Sincronizar" busca por nombre e idioma y no borra las variables asociadas aquí.
 */

export interface CampaignTemplateSeed {
  name: string;
  language: string;
  category: string;
  /** Estado inicial si no existe: LOCAL (falta enviarla a Meta) o APPROVED (ya existe en toda cuenta). */
  status: 'LOCAL' | 'APPROVED';
  header_type: 'NONE' | 'TEXT' | 'DOCUMENT';
  header_text: string | null;
  body_text: string;
  footer_text: string | null;
  buttons: { type: string; text: string; url: string | null; phone_number: string | null }[];
  /** Nombres de campaign_variables en el orden de los {{n}} del cuerpo y luego del botón. */
  variables: string[];
}

/** [verificationUrl]: enlace del botón con {{1}} = token (SEED_VERIFICATION_URL). */
export const campaignTemplates = (verificationUrl: string): CampaignTemplateSeed[] => [
  {
    // La envía ms-verification con el enlace para verificar la identidad y firmar (formatos y ventas).
    name: 'verificacion_identidad_v2',
    language: 'es',
    category: 'UTILITY',
    status: 'LOCAL',
    header_type: 'TEXT',
    header_text: 'Confirmacion de identidad',
    body_text:
      'Hola {{1}}, para proteger tu cuenta necesitamos confirmar que eres tú antes de firmar {{2}}.\n' +
      'Solo necesitas tu *cédula* y tu *camara*. Inttelgo nunca te pedirá contraseñas ni codigos por este medio.\n' +
      '*El enlace es personal y vence en 30 minutos.*',
    footer_text: 'Si no solicitaste esto, ignora este mensaje',
    buttons: [{ type: 'URL', text: 'Confirmar identidad', url: verificationUrl, phone_number: null }],
    variables: ['verificacion_nombre', 'verificacion_titulo', 'verificacion_token'],
  },
  {
    // La envía ms-installation con el PDF del contrato de la venta ya firmado (encabezado DOCUMENT).
    name: 'contrato_venta',
    language: 'es',
    category: 'UTILITY',
    status: 'LOCAL',
    header_type: 'DOCUMENT',
    header_text: null,
    body_text:
      'Hola {{1}}, gracias por confiar en Inttelgo. Te enviamos el contrato de {{2}} con tu firma verificada.\n' +
      'Guárdalo para tus registros.',
    footer_text: 'Inttelgo',
    buttons: [],
    variables: ['contrato_nombre', 'contrato_titulo'],
  },
  {
    // La envía ms-pse con el PDF del comprobante cuando una transacción PSE queda aprobada o rechazada.
    name: 'comprobante_pago',
    language: 'es',
    category: 'UTILITY',
    status: 'LOCAL',
    header_type: 'DOCUMENT',
    header_text: null,
    body_text:
      'Hola {{1}}, tu pago PSE quedó *{{2}}*.\n' +
      'Valor: {{3}}\nCUS: {{4}}\nFecha: {{5}}\n' +
      'Te enviamos el comprobante.',
    footer_text: 'Inttelgo',
    buttons: [],
    variables: ['comprobante_nombre', 'comprobante_estado', 'comprobante_valor', 'comprobante_cus', 'comprobante_fecha'],
  },
  {
    // La envía ms-pse con el PDF del comprobante cuando se factura un pago recibido por ComboPay.
    name: 'comprobante_pago_combopay',
    language: 'es',
    category: 'UTILITY',
    status: 'LOCAL',
    header_type: 'DOCUMENT',
    header_text: null,
    body_text:
      'Hola {{1}}, recibimos tu pago de la factura {{2}} por ComboPay.\n' +
      'Valor: {{3}}\nCUS: {{4}}\nFecha: {{5}}\n' +
      'Te enviamos el comprobante.',
    footer_text: 'Inttelgo',
    buttons: [],
    variables: ['combopay_nombre', 'combopay_factura', 'combopay_valor', 'combopay_cus', 'combopay_fecha'],
  },
  {
    name: 'hello_world',
    language: 'en_US',
    category: 'UTILITY',
    status: 'APPROVED',
    header_type: 'TEXT',
    header_text: 'Hello World',
    body_text:
      'Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message notification ' +
      'from the Cloud API, hosted by Meta. Thank you for taking the time to test with us.',
    footer_text: 'WhatsApp Business Platform sample message',
    buttons: [],
    variables: [],
  },
];
