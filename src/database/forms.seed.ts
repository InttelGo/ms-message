import type { FormField, WhatsappFormDoc } from './documents';

type FormSeed = Pick<WhatsappFormDoc, 'name' | 'description' | 'categories' | 'target_type' | 'require_document' | 'title' | 'intro_text'
  | 'submit_label' | 'benefit_type' | 'benefit_text' | 'closing_text' | 'fields'>;

const SCALE = ['1 - Muy malo', '2 - Malo', '3 - Regular', '4 - Bueno', '5 - Excelente'];

const rating = (key: string, label: string, question: string): FormField => ({
  key,
  label,
  question,
  type: 'radio',
  required: true,
  helper_text: null,
  options: SCALE.map((title, index) => ({ id: String(index + 1), title })),
});

/** Formularios de WhatsApp iniciales. Quedan en "Local": se revisan en App, se envían a Meta y se publican. */
export const FORMS: FormSeed[] = [
  {
    name: 'Encuesta de instalación',
    description:
      'Hola 👋, te escribimos de INTTEL GO. Queremos saber cómo te fue con la instalación que tuviste recientemente con nosotros. Son 7 preguntas cortas y no te toma más de 2 minutos.',
    categories: ['SURVEY'],
    target_type: 'installation',
    require_document: true,
    title: 'Encuesta de instalación',
    intro_text: 'Califica del 1 al 5, siendo 1 muy malo y 5 excelente.',
    submit_label: 'Enviar respuestas',
    benefit_type: 'both',
    benefit_text: null,
    closing_text: [
      '📌 *Información para tener en cuenta:*',
      '🛠️ *Soporte técnico:* 302-213-91-06. Lo encuentras en la parte de arriba del módem; comunícate si presentas alguna inconsistencia en el servicio.',
      '📞 *Línea administrativa:* 300-269-8767, para cambios de plan, traslados, acuerdos de pago y cualquier inquietud administrativa.',
      '🎡 *Ruleta de descuentos:* paga tu factura por PSE o en nuestras oficinas de forma anticipada y participa por el 5%, el 10% o un premio sorpresa. Es válida solo para pagos antes del 30 de cada mes.',
      '💳 *Primer pago por PSE:* al pagar por primera vez por este medio obtienes un 10% de descuento.',
      '📱 *Síguenos en nuestras redes sociales:* Facebook, Instagram y TikTok.',
      '🗓️ *Fechas de pago:* del 1 al 5 de cada mes.',
      '¡Muchas gracias y que tengas un excelente día!',
    ].join('\n\n'),
    fields: [
      rating('instalacion', 'Instalación', '¿Cómo calificarías la instalación realizada por el técnico?'),
      rating('asesoramiento', 'Información y asesoramiento', '¿Cómo calificarías la información y el asesoramiento entregados por el técnico?'),
      rating('expectativas', 'Expectativas', '¿La instalación cumplió tus expectativas?'),
      rating('presentacion', 'Presentación y amabilidad', '¿Cómo calificarías la presentación y amabilidad del técnico?'),
      rating('contrato', 'Contrato', '¿El técnico te aclaró lo relacionado con el contrato?'),
      rating('recomendacion', 'Recomendación', '¿Nos recomendarías como tu proveedor de servicio?'),
      {
        key: 'sugerencias',
        label: 'Tus sugerencias',
        question: '¿Qué sugerencias tienes para mejorar nuestros servicios?',
        type: 'textarea',
        required: false,
        helper_text: null,
        options: null,
      },
    ],
  },
];
