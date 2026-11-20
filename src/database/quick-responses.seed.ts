/**
 * Respuestas rápidas iniciales (colección quick_responses), tomadas de la base actual.
 * Muchos asesores comparten los mismos textos: se definen una vez y cada usuario recibe su lista de atajos.
 */

export interface QuickResponseSeed {
  user_id: number;
  key: string;
  content: string;
  active: boolean;
}

// ---------------------------------------------------------------- textos de ventas

const PAGO_PSE = 'Estimado usuario su pago ya se encuentra en sistema ¿Hay algo más en qué le podamos ayudar?';
const LINK_COMBOPAY =
  'Hola!, no hagas mas filas para realizar el pago de tu factura, hazlo de manera ágil, segura y rapida\n1. Ingresa al siguiente link : https://combopay.co/invoices/inttel-go-sas\n2. Ingresa el número de documento del titular\n3. Da clic en pagar factura\n4. Selecciona el banco, con el que vas a pagar tu factura (también puedes realizar tu pago con nequi o daviplata)\n5.Una vez realizado el pago, no olvides enviar el comprobante de pago junto con tu número de cedula.\nSi tienes dudas acerca de cómo realizar el pago puedes consultar dando clic aquí 👉https://www.youtube.com/watch?v=6k_lXg2lVhg👈\nGracias por preferirnos!.';
const DATO = 'Me puede por favor indicar nombre y número de cédula del titular de la línea.';
const TARDE = 'Buenas tardes, gracias por comunicarse con la línea de ventas de Inttel Go ¿En que le podemos ayudar?.';
const DIAS = 'Buenos días, gracias por comunicarse con la línea de ventas de Inttel Go¿En que le podemos ayudar?.';
const DIRECCION = 'Me podría por favor indicar barrio y dirección de la vivienda.';
const SOPORTE =
  'Por favor remitir está solicitud a la línea de soporte técnico allí un ingeniero especializado revisará el caso, comuníquese a la línea telefónica o WhatsApp 3022139106, gracias por preferirnos.';
const GRACIAS_POLLA =
  'Estimado usuario te invitamos a partir de nuestra polla futbolera ⚽🇨🇴\nIngresa al siguiente link para participar\nhttps://inttelgo.com/mundial-2026 \n\n¡Muchas gracias por preferirnos!';
const PLANES =
  'Tenemos los siguientes planes de Internet:\n\n1. Internet 200 Mbps = $55.000.\n2. Internet 300 Mbps= $70.000.\n3. Internet 500 Mbps= $90.000.\n4. Internet 750 Mbps= $120.000.\n5. Internet 920 Mbps= $150.000.\n\nPlanes de Internet + TV\n\n6. Internet 200 Mbps + TV= $80.000.\n7. Internet 300 Mbps+ TV= $95.000.\n8. Internet 500 Mbps+ TV= $115.000.\n9. Internet 750 Mbps+ TV= $145.000.\n10. Internet 920 Mbps+ TV= $175.000';
const NO_COBERTURA =
  'Lamentablemente, no contamos con la cobertura en esa zona. Estaremos trabajando para brindarte nuestro servicio.\n¡Gracias por preferirnos!';
const CAMBIO_PLAN =
  'CAMBIO DE PLAN\n\nEstimado usuario, para la solicitud de CAMBIO DE PLAN, debe efectuar el siguiente proceso:\n\n1. Diligenciar el formato de solicitud que se adjuntará en este mensaje; recuerde que debe llevar la firma del titular tal y como está en su documento de identidad.\n2. Anexar copia de documento de identidad del titular.\n\nEnviar los documentos anteriormente nombrados a esta línea de WhatsApp o radicarla en una de nuestras oficinas.\n3.  Por favor dejar en blanco   la sección* tiempo de permanencia mínimo * Ya que este será diligenciado por  por parte de nuestros de nuestros colaboradores cuando se active el nuevo plan solicitado\n\nNOTA:\n\n*ESTA SOLICITUD SE DEBE RADICAR POR PARTE DEL USUARIO ANTES DEL 30 DE CADA MES, YA QUE SU FACTURA SE CREA EL DIA 1 DEL SIGUIENTE MES.*';
const documentos = (permanencia: string) =>
  `Documentos requisito para la solicitud del servicio:\n\n1. Fotocopia de la cédula del suscriptor\n2. Fotocopia de un recibo público en donde se instalará el servicio\n3. 2 números de teléfono de contacto (el primero del titular y el segundo de apoyo, indicando nombre quién lo atiende: familiar, compañero u otro)\n4.Correo electrónico, para la facturación electrónica\n5.Tipo de plan en el que está interesado.\n\nTener en cuenta:\n\n1. El valor del tiempo a consumir, el sistema de pago se realiza mes anticipado\n2. Cláusula de permanencia mínima de ${permanencia} meses\n3. Tiempo estimado de instalación es de 3 a 5 días hábiles.\n4. El pago lo realiza el día que los técnicos le instalen el servicio.\nRecuerde que puede enviar los documentos vía WhatsApp o llevarlos a la oficina por ventanilla.`;
const DOCUMENTOS_FOTO =
  'Documentos requisito para la solicitud del servicio:\n\n1. Foto de la cédula del suscriptor\n2. Foto de un recibo público en donde se instalará el servicio\n3. 2 números de teléfono de contacto (el primero del titular y el segundo de apoyo, indicando nombre quién lo atiende: familiar, compañero u otro)\n4.Correo electrónico, para la facturación electrónica\n5.Tipo de plan en el que está interesado.\n\nTener en cuenta:\n\n1. El valor del tiempo a consumir, el sistema de pago se realiza mes anticipado\n2. Cláusula de permanencia mínima de 6 meses.\n3. Tiempo estimado de instalación es de 3 a 5 días hábiles.\n4. El pago lo realiza el día que los técnicos le instalen el servicio.\nRecuerde que puede enviar los documentos vía WhatsApp.';
const TRASLADO =
  'CAMBIO DE DOMICILIO O TRASLADO DE SERVICIO\n\nEstimado usuario, le recordamos que según lo estipulado en el contrato firmado (páginas 1 - 3) para la solicitud de CAMBIO DE DOMICILIO O TRASLADO DE SERVICIO debe efectuar el siguiente proceso:\n\n1. Copia recibo público del hogar para verificar la cobertura en la dirección. *OBLIGATORIO.*\n2. Anexar copia de documento de identidad del titular. *OBLIGATORIO.*\n\nNOTA\n\nEnviar los documentos anteriormente nombrados a esta línea de WhatsApp o radicarla en una de nuestras oficinas.\n*ESTA SOLICITUD SE DEBE RADICAR POR PARTE DEL USUARIO CON 5 DÍAS HÁBILES DE ANTELACIÓN PARA EL CUMPLIMIENTO Y AGENDAMIENTO DE LA SOLICITUD*.\n\n*TRASLADO TIENE UN COSTO DE 20.000 SOLO INTERNET*.\n\n*EL TRASLADO DE INTERNET Y TELEVISIÓN 30.000*.\n\n*DENTRO DE LA MISMA VIVIENDA TENDRIA UN COSTO DE INTERNET+TV $20.000*.\n\n*SOLO INTERNET $10.000*.';
const AUDIOS = 'Estimado usuario,el sistema no me permite escuchar archivos de audio.';
const SOLICITUD =
  'Estimado usuario su solicitud ya se encuentra en sistema por favor estar muy pendiente de las líneas telefónicas un asesor se comunicará con usted para programar el proceso recuerde que el proceso tiene fecha limite de 3 a 5 días hábiles.';
const AYUDA = '¿Hay algo mas en que le podamos ayudar?.';
const HORARIO =
  'Nuestro horario de atención.\nLunes a Viernes de 8;15 am a 12:30 - 1:30 pm a 5:00 pm\nsábados de 8:15 am a 1:30 pm.';
const OFICINAS =
  'Nuestras oficinas están ubicadas en:\n*Santo Domingo:* CRA 37 ESTE # 44A -91.\n*Isla:* CALLE 42 # 41C – 04.\n*Quintanares:* TRANSV 9 ESTE #44 – 18.\n*Ciudadela sucre:* CALLE 36 # 44 - 34 ESTE.\n*Paraiso:* CALLE 71P SUR # 27J - 07.\n*Vista Hermosa:* Dg. 71b Sur #18 i 95 SUR.\n*La Estrella:* CRA 18a BIS # 73 – 09.\n*Tesoro:* CALLE 78C # 18G - 10.\n*San Joaquin:* CRA 17A #77-44 sur.\n*Quintas del sur:* CALLE 70C SUR # 17C - 18.';
const PUERTOS =
  'Gracias por su amable espera en línea estimado usuario me indican en este momento que tenemos el proceso en estado prioritario estamos esperando la confirmación de la ingeniería para enviar el proceso por favor estar muy atento a las líneas telefónicas un día antes el asesor se comunicará con ustedes para confirmar el proceso de instalación.';
const GAMER_PRECIOS =
  '1. *Plan Gamer 500 megas solo internet* con Ip publica (Nat Abierto) 100 mil.\n*Plan Gamer 500 megas internet + TV* con Ip publica (Nat Abierto) 130 mil.';
const COMPROBANTE =
  'Estimado usuario por al realizar su pago pse es muy importante que envié el comprobante de pago para verificar que subió correctamente a sistema\nEn breve sería reactivado el servicio.';
const repetidor = (costo: string) =>
  `Estimado usuario, para la solicitud de repetidor debe tener en cuenta las siguientes indicaciones:adquirir el módem repetidor en su domicilio, predio o vivienda\n\n1. El módem repetidor tiene un costo de *$${costo} pesos ( que incluye el módem repetidor + 10 metros de cableado UTP ), el cableado adicional que solicite tendrá un costo adicional, al mencionado previamente*\n2. El módem repetidor queda a propiedad del usuario para lo cuál, en caso de soportes tales como:\n\n2.1. Recordatorios de clave\n\n2.2. Cambios de clave\n\n2.3. Reseteo de módem ( configuración a fabrica )\n\n2.4. Daños físicos al modem como averías rupturas entre otras. *La empresa Inttelgo no hará soportes, en caso tal de realizarlos, cada proceso tendrá un costo adicional, dependiendo de que novedad presente con el modem repetidor*\n\nEl técnico una vez instale el módem repetidor le indicará como ingresar al mismo como puede cambiar la clave y demás. Posterior a ellos, si se solicita soporte de cualquiera de los items mencionados previamente, tendrá un costo adicional.`;
const NOVEDAD =
  'Estimado usuario, En este momento, la red se encuentra en mantenimiento preventivo. El área encargada ya está verificando la situación para restablecer el servicio en el menor tiempo posible.\n\nPor favor, no mover ni manipular el módem, ya que el servicio se restablecerá de forma automática  en máximo 30 minutos, una vez finalicen las labores de mantenimiento.\n\nAgradecemos su comprensión.';
const PAGO_CORTE =
  'Estimado usuario su pago ya se encuentra en sistema, máximo en una hora sería restablecido el servicio\n¿Hay algo más en qué le podamos ayudar?.';

/** Atajos de ventas en el orden de la base; cada usuario puede cambiar algunos textos (`overrides`). */
function sales(userId: number, overrides: Record<string, string> = {}): QuickResponseSeed[] {
  const base: [string, string][] = [
    ['/Pagopse', PAGO_PSE],
    ['/Link', LINK_COMBOPAY],
    ['/Dato', DATO],
    ['/Tarde', TARDE],
    ['/Dias', DIAS],
    ['/Dirección', DIRECCION],
    ['/Soporte', SOPORTE],
    ['/Gracias', GRACIAS_POLLA],
    ['/Planes', PLANES],
    ['/No cobertura ', NO_COBERTURA],
    ['/Cambio de plan', CAMBIO_PLAN],
    ['/Documentos', documentos('10')],
    ['/Traslado', TRASLADO],
    ['/Audios', AUDIOS],
    ['/Solicitud', SOLICITUD],
    ['/Ayuda', AYUDA],
    ['/Horario', HORARIO],
    ['/Oficinas', OFICINAS],
    ['/Puertos', PUERTOS],
    ['/Gamer', GAMER_PRECIOS],
    ['/Comprobante', COMPROBANTE],
    ['/Repetidor', repetidor('70.000')],
    ['/Novedad', NOVEDAD],
    ['/Pago corte', PAGO_CORTE],
  ];
  return base.map(([key, content]) => ({ user_id: userId, key, content: overrides[key] ?? content, active: true }));
}

// ---------------------------------------------------------------- textos de soporte

const SUPPORT: [string, string][] = [
  ['/corte', 'Estimado usuario, su servicio se encuentra en estado de corte por facturación. Para mayor información sobre su factura, puede comunicarse llamando al 601 7940127 o escribiendo al WhatsApp +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.'],
  ['/megas', 'Buen día, señor@ __________, Inttel Go, le informa que el aumento de megas ha sido realizado, su nuevo plan es ___________.'],
  ['/mac', 'Buen día, para realizar el bloqueo de un dispositivo, requerimos la siguiente información \n1. Número de documento del titular.\n2. Nombre de la red wifi actual.\n3. Mac del dispositivo a bloquear. Ejemplo (A6:0B:B0:35:68:CD)\n*Todos los datos deben ser enviados por escrito gracias.'],
  ['/Confirmacion', 'Buen día,  señor@ _.\n\nDesde INTTEL GO queremos realizar seguimiento a la visita técnica realizada recientemente. \n¿Nos podría confirmar, por favor, si el servicio de internet se encuentra funcionando correctamente y si el inconveniente reportado fue solucionado?\n\nAgradecemos su confirmación y, si presenta alguna novedad, quedamos atentos para brindarle el soporte correspondiente.'],
  ['/ActualizacionDatos', 'Estimado usuario, para control y calidad de su servicio, por favor, indíquenos el numero de cedula del titular del servicio y adicional confírmenos los siguientes datos:\n1. Número de celular.\n2. Dirección del domicilio exacta o foto de placa.\n3. Correo electrónico.'],
  ['/reconexion', 'Buen día, gracias por su pago, su comprobante será enviado al área de facturación. Su servicio se habilitará en máximo una hora. \n\n*Nota: Toda la información de su factura la podrá obtener llamando al 601 7940127 o escribiendo al WhatsApp +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.*'],
  ['/tv', 'Estimado usuario, actualmente estamos realizando optimizaciones en la señal digital y analógica del servicio de TV, con el objetivo de mejorar la experiencia audiovisual.\nDurante este proceso podrías notar leves variaciones temporales en la calidad. En un momento estará nuevamente disponible nuestra señal. ¡Gracias por tu comprensión!'],
  ['/contraseña', 'Hola, para el cambio de contraseña le solicitamos la siguiente información:\n\n1. Número de documento del suscriptor (*sin espacios, puntos ni comas*)\n2. Fecha de expedición del documento del suscriptor ( *día/mes/año*)\n3. Nueva contraseña. Recuerde que debe tener mínimo 8 letras, o números. (*La contraseña no debe llevar espacios ni caracteres especiales tales como "ñ" tildes etc*).\n4.Nombre actual de Red ejemplo (familia perez)\n\n*Todos los datos deben ser escritos*\n\nMuchas gracias'],
  ['/ocultar', 'https://www.xatakandroid.com/tutoriales/como-configurar-forma-manual-conexion-wifi-movil-android\n\n*Le recomendamos por favor leer este pequeño instructivo antes de hacer el proceso debido a que cuando se oculte la red el proceso de configuración en los teléfonos se debe realizar de manera manual. Una vez leído el documento nos sindica si ejecutamos el procedimiento.*'],
  ['/gracias', 'Agradecemos su comunicación con Inttel Go – Soporte Técnico.\n\nSi presenta alguna otra novedad, no dude en contactarnos.\n\nLe deseamos un excelente día.'],
  ['/atentos', 'Quedamos atentos ante cualquier novedad o inquietud, acerca de su nuevo plan. '],
  ['/nombre', 'Hola, para el cambio de contraseña y nombre de red wifi le solicitamos la siguiente información:\n\n1. Número de documento del suscriptor (*sin espacios, puntos ni comas*)\n2. Fecha de expedición del documento del suscriptor (*día/mes/año*)\n3. Nueva contraseña. Recuerde que debe tener mínimo 8 letras, o números. (*La contraseña no debe llevar espacios ni caracteres especiales tales como “ñ” tildes, etc.*).\n4. Nombre actual de Red ejemplo (FAMILIA PEREZ)\n5. Nuevo nombre de red wifi ejemplo (FAMILIA GONZALEZ).\n*Todos los datos deben ser escritos*\n\nMuchas gracias'],
  ['/tvfalla', 'Por favor nos indica que falla presenta, en cuantos televisores y por favor nos comparte foto o vídeos de la falla de los canales para realizar un diagnóstico exacto gracias.'],
  ['/pon', 'Por favor me indica si el modem está alumbrando un bombillo de color rojo.'],
  ['/franja', 'Gracias por su espera; *se agendará al personal técnico a hacer una visita antes de las 5:00 p.m.* En caso de que no alcance a pasar el técnico por la agenda que tiene programada, se reagendará para el día de mañana de 8:30 a.m. a 5:00 p.m.'],
  ['/administrativo', 'Estimado usuario, para procesos administrativos *(retiros, cambios de plan, traslados, solicitud de link de pago, entre otros),* le solicitamos, por favor, comunicarse llamando al 601 7940127 o escribiendo al +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.'],
  ['/lentitud', 'Por favor, me indica el nombre de su red WiFi y la cantidad de dispositivos conectados en este momento a la red WiFi. Gracias.'],
  ['/ajuste', 'Muchas gracias, en este momento realizaremos un ajuste al modem, el mismo deberá reiniciarse para tomar el cambio que se está aplicando, por favor únicamente reinicie los dispositivos afectados, puede comprobar su navegación posterior a 10 minutos, si continúa la novedad, le solicitamos por favor vuelva a comunicarse con nosotros.\n\nLe recordamos que si presenta alguna novedad que dure más de 10 minutos con gusto puede comunicarse y si es necesario se remitirá nuestro personal técnico.'],
  ['/tecnicosabado', 'Gracias por su espera, *Se agendará al personal técnico para realizar una visita en el horario de 8:30 a.m. a 12:00 p.m.*'],
  ['/tecnicotarde', 'Gracias por su espera. *Se agendará al personal técnico a hacer una visita en el horario de 12:00 p.m. a 5:00 p.m.*'],
  ['/evidencia', 'Estimado usuario, el modem no nos reporta falla, por favor nos puede enviar fotos o videos donde se evidencie la falla para realizar un dictamen exacto gracias'],
  ['/Falla', 'Indíquenos qué fallas presenta, en qué dispositivos (por ejemplo: celulares, televisores, etc.) y en qué páginas se presenta la novedad (por ejemplo: YouTube, Facebook, entre otras). Asimismo, envíenos fotos o videos de estas fallas para llevar a cabo un diagnóstico preciso, gracias.'],
  ['/cedula', 'Por favor, indíquenos el número de documento del titular de línea sin espacios y sin puntos, gracias.'],
  ['/audio', 'Estimado usuario, nuestra plataforma no permite la reproducción de audios ni la recepción de llamadas por WhatsApp. ¿En qué puedo ayudarle el día de hoy?'],
  ['/saludo', 'Gracias por comunicarte con Soporte Técnico de INTTEL GO. ¿Cómo le puedo colaborar el día de hoy?'],
  ['/prueba', 'Muy bien, para validar su servicio, por favor realizaremos el siguiente procedimiento:\n1. El test de velocidad se debe realizar con un único dispositivo conectado, para lo cual puede confirmar los equipos conectados con la siguiente aplicación: https://play.google.com/store/apps/details?id=com.overlook.android.fing, cuando se confirme un solo equipo o dispositivo podemos seguir con el siguiente paso. (*Esta aplicación es únicamente para confirmar los usuarios conectados a su red en el momento que realiza la verificación*)\n2. *Para verificar su velocidad*, puede acceder desde Play Store https://play.google.com/store/apps/details?id=org.zwanoo.android.speedtest&hl=es_419 , *recuerde por favor estas recomendaciones antes de realizar el test de velocidad*\n2.1: El test debe hacerse con único dispositivo por wifi y lo más cercano posible al módem\n2.2: Si su plan contratado es superior a 50 MB, el test se debe verificar vía cable conectado a un PC, ya que por wifi el plan cargará a máximo 35 MB\n2.3: Si su plan es superior a 100 MB, puede comprobar el mismo vía cable (tipo categoría 6E), y los requisitos de la tarjeta tengan la capacidad  máxima de 1 GB o 1000 MB.'],
  ['/pago', 'Hola!, no hagas mas filas para realizar el pago de tu factura, hazlo de manera ágil, segura y rapida\n1. Ingresa al siguiente link : https://combopay.co/invoices/inttel-go-sas\n2. Ingresa el número de documento del titular\n3. Da clic en pagar factura\n4. Selecciona el banco, con el que vas a pagar tu factura (también puedes realizar tu pago con nequi o daviplata)\n5.*Una vez realizado el pago, no olvides enviar el comprobante de pago junto con tu número de cedula.*\nSi tienes dudas acerca de cómo realizar el pago puedes consultar dando clic aquí 👉https://www.youtube.com/watch?v=6k_lXg2lVhg👈\nGracias por preferirnos!.'],
  ['/plazo', 'Muy buen día, para plazos de pago. Puede comunicarse llamando al 601 7940127 o escribiendo al WhatsApp +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.'],
  ['/tecnicodia', 'Gracias por su espera. *Se agendará al personal técnico para hacer una visita en el horario de 8:30 a.m. a 2:00 p.m.*'],
  ['/fing', 'Puede utilizar la siguiente aplicación para saber cuántos equipos tiene conectados en tiempo real en su red :\nhttps://play.google.com/store/apps/details?id=com.overlook.android.fing'],
  ['/cambio', 'Le informamos que se ha realizado efectivamente el cambio de la contraseña de su red Wi-Fi.'],
  ['/utp', 'Buen día, estimado cliente, por favor le pedimos que con mucho cuidado desconecte el módem de la toma corriente y en 30 segundos conectelo nuevamente. Nos confirma si sube el servicio correctamente. '],
  ['/recordatorio', 'Buen día, para el recordatorio de la contraseña solicitamos la siguiente información:\n\n1. Número de documento del suscriptor\n2. Fecha de expedición del documento del suscriptor\n3.Nombre actual de Red ejemplo (familia perez)\n\n*Todos los datos deben estar escritos*\n\nMuchas gracias'],
  ['/mañana', 'Gracias por su espera. *Se agendará al personal técnico para hacer una visita el día de mañana en el horario de 8:30 a.m. a 5:00 p.m.*'],
  ['/temporal', '📢 ¡Tenemos una nueva línea de atención para nuestros procesos administrativos!\nComo: \n* Información sobre su facturación y link de pagos.\n* Traslados, cambios de plan y retiros\n\nCon el fin de brindarte un mejor servicio, hemos habilitado nuestra nueva línea oficial de WhatsApp.\n\n💬 Escríbenos aquí:\n+57 1 7940127\n\nNuestro equipo estará disponible para atender tus solicitudes, resolver tus inquietudes y brindarte la mejor atención.'],
  ['/Seguimiento', 'Buen día, nos comunicamos de la empresa Inttel Go del área de soporte técnico; nos indican que presenta  inconvenientes con el servicio. ¿Cómo le podemos colaborar?'],
  ['/tdt', 'Hola, te informamos que la señal análoga está en proceso de apagado a nivel nacional.\nPor este motivo algunos canales están desapareciendo y la calidad de audio y video está disminuyendo.\n\nINTTELGO te ofrece una solución sin cambiar tu televisor antiguo:\nDisponemos de decodificador TDT, que se conecta a tu TV y te permite ver señal digital con más de 140 canales en mejor calidad.\n\nSi deseas más información, estamos atentos.'],
  ['/link', 'Buen día, en la línea administrativa *+57 1 7940127* le colaboran con toda la información de su factura y generando su link de pago; por favor, dejar mensaje vía WhatsApp; su solicitud será atendida en orden de llegada.'],
  ['/magis', 'Estimado usuario tener presenta que para la plataforma Xuper TV, (antigua magis tv) se recomienda conectar por cable UTP el televisor par tener una mayor estabilidad, ya que a esta no le otorgamos soporte al ser una aplicación pirata.'],
  ['/sorteo', 'Buen día. Estimado usuario, para mayor información sobre nuestros sorteos, por favor, comunicarse llamando al 601 7940127 o escribiendo al WhatsApp +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.'],
  ['/Remoto', 'En este momento no tenemos acceso remoto al módem, se enviará un personal técnico a realizar el cambio directamente en el domicilio.\n\nGracias por su espera, haciendo el diagnóstico de su servicio *me es necesario agendar al personal técnico a realizar una vista antes  de las 5:00 p.m.* En caso de que no alcance a pasar el técnico por agenda, se reagendara para el día de mañana de 8:00 a 2:00 pm.'],
  ['/Fin', 'Gracias por la información, por favor estar atent@ a la comunicación del personal técnico'],
  ['/control', 'Estimado usuario para control y calidad de su servicio, por favor nos confirma los siguientes datos\n1. Número de celular donde el personal técnico se pueda comunicar. \n2. dirección del domicilio exacta o foto de placa o ubicación.'],
  ['/realizara', 'El cambio de contraseña se realizará en este momento. \n\nNota: Para que los cambios se apliquen correctamente, el módem se reiniciará. \nUna vez finalizado el proceso, le solicitamos reconectar sus dispositivos utilizando la nueva clave.'],
  ['/navidad', 'Inttelgo te desea a ti y a los tuyos feliz navidad y prosperas fiestas, gracias por elegirnos.'],
  ['/ajustetv', 'Gracias estamos aplicando un ajuste el servicio ( internet + tv ) estará reiniciando por 10 minutos de 1 a 3 veces consecutivas, para lo cual le pedimos unicamente sintonizar los tv en análoga o digital según su preferencia, posterior a los 10 minutos por favor no mover ni desconectar el equipo ya que afecta la configuración que se aplicará'],
  ['/Gamer', 'Estimado usuario, el plan *Gaming* o *Gamer* maneja muchos beneficios de los cuales puede disfrutar con su consola.\n1. NAT abierto (Para que pueda disfrutar una mejor experiencia con su consola, sin restricciones).\n2. 500 MB totalmente simétricos (plan de descarga como de subida son iguales).\n3. IP pública (navegue sin restricciones; con *Inttelgo* te ofrece una IP sin restricción de navegación; adicional, somos pioneros en implementación IPV4/IPV6).\nPara mayor información del plan, lo puede consultar a través de nuestra línea administrativa +57 1 7940127; allí encontrará información como precios y requisitos para adquirirlo. Gracias por preferirnos. \n*Inttelgo velocidad en tus manos.*'],
  ['/pse', 'Buen día, gracias por su pago; su comprobante será enviado al área de facturación. \n\n*Nota: Toda la información de su factura la podrá obtener llamando al 601 7940127 o escribiendo al WhatsApp +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.'],
  ['/ventas', 'Buen día, Inttel Go ha habilitado una nueva línea de ventas para ti, en la cual podrás encontrar todo lo relacionado con los planes, instalaciones y cobertura. Puedes comunicarte llamando al 601 7940127 o escribiendo a la línea de WhatsApp +57 1 7940127. Su solicitud será atendida en orden de llegada. Gracias por preferirnos.'],
  ['/horario', '* Nuestros Horarios de atención al público:\nLunes a viernes: 8:20 am-12:00 pm y 1:00 pm— 5:00 pm.\n* Solo oficina Santo Domingo  \nHorario continuó  de 8:20 a 5:00 pm\n* Sábado: 8:20 am a 12:00 pm.\n*No hay atención al público los días domingos ni festivos*'],
  ['/horario soporte', '* Nuestros Horarios de atención :\nLunes a viernes: 8:00 am-8:00 pm\nSábado y festivos: 8:00 am a 7:30 pm.\n'],
];

function support(userId: number): QuickResponseSeed[] {
  return SUPPORT.map(([key, content]) => ({ user_id: userId, key, content, active: true }));
}

const one = (user_id: number, key: string, content: string, active = true): QuickResponseSeed => ({ user_id, key, content, active });

// ---------------------------------------------------------------- por usuario

export const QUICK_RESPONSES: QuickResponseSeed[] = [
  ...sales(27, { '/Gracias': '¡Muchas gracias por preferirnos! Esperamos poder servirte nuevamente.' }),
  one(27, '/noche', 'Buenas noches, gracias por comunicarse con la línea de ventas de Inttel Go ¿En que le podemos ayudar?.\n'),
  one(27, '/zona2', 'Estimado usuario, le informamos que actualmente se presenta una falla general que está afectando el servicio de internet en la zona de LUCERO y PARAÍSO. Nuestro equipo técnico ya se encuentra trabajando para identificar la causa y restablecer el servicio en el menor tiempo posible.\n\nLamentamos los inconvenientes ocasionados y agradecemos su comprensión y paciencia. Tan pronto la incidencia sea solucionada, el servicio se normalizará de manera automática.'),

  ...sales(70, {
    '/Gracias': '¡Muchas gracias por preferirnos! Esperamos servirte nuevamente ',
    '/Documentos': documentos('6'),
    '/Horario': 'Nuestro horario de atención.\nLunes a Viernes de 8:20 am a 12:00 - 1:00 pm a 5:00 pm\nsábados de 8:20 am a 12:00 pm.',
    '/Repetidor': repetidor('110.000'),
  }),
  one(70, '/win', 'Estimado usuario, podemos ofrecerle el servcio de  WINSPORT, manejamos los siguientes planes:\nPlan personal : 1 pantalla por una valor de 25.000 la mensualidad.\nPlan familiar: 3 pantallas por un valor de 55.000 la mensualidad. \nTiempo de instalacion de 3 a 5 dias habiles y cuenta con una clausula de permanencia de 10 meses.'),

  // 78 no tiene /Ayuda: en su lugar quedó /prueba, inactiva.
  ...sales(78).filter((item) => item.key !== '/Ayuda'),
  one(78, '/prueba', '¿Hay algo mas en que le podamos ayudar?', false),
  one(78, '/Creacion', '*esto es una prueba de creacion*'),

  ...sales(4),
  ...sales(64),
  ...sales(82, {
    '/Gracias': '¡Muchas gracias por preferirnos!, Esperamos servirte nuevamente.',
    '/Documentos': DOCUMENTOS_FOTO,
    '/Solicitud':
      'Estimado usuario su solicitud ya se encuentra en sistema por favor estar muy pendiente de las líneas telefónicas un asesor se comunicará con usted para programar el proceso recuerde que el proceso tiene fecha limite de 3 a 5 días hábiles sin contar domingos ni festivos.',
    '/Repetidor': repetidor('110.000'),
  }),

  one(0, '/prueba', 'esto es una prueba de mensaje rapido'),

  ...support(59),
  ...support(86),
  ...support(44),
  ...support(85),
];
