import { BadRequest } from './exceptions';

type Test = (head: Buffer) => boolean;

const ascii = (head: Buffer, offset: number, text: string): boolean => head.toString('latin1', offset, offset + text.length) === text;
const starts = (head: Buffer, ...bytes: number[]): boolean => bytes.every((byte, index) => head[index] === byte);

const image: Test = (h) => starts(h, 0x89, 0x50, 0x4e, 0x47) || starts(h, 0xff, 0xd8, 0xff) || ascii(h, 0, 'GIF8') || (ascii(h, 0, 'RIFF') && ascii(h, 8, 'WEBP'));
const media: Test = (h) =>
  ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].some((atom) => ascii(h, 4, atom)) ||
  (ascii(h, 0, 'RIFF') && (ascii(h, 8, 'WAVE') || ascii(h, 8, 'AVI '))) ||
  ['OggS', 'ID3', 'ADIF', '#!AMR', 'fLaC'].some((mark) => ascii(h, 0, mark)) ||
  starts(h, 0x1a, 0x45, 0xdf, 0xa3) ||
  (h[0] === 0xff && (h[1] & 0xe0) === 0xe0);
const zip: Test = (h) => ascii(h, 0, 'PK');
const office: Test = (h) => starts(h, 0xd0, 0xcf, 0x11, 0xe0) || zip(h);
const plain: Test = (h) => (starts(h, 0xff, 0xfe) || starts(h, 0xfe, 0xff) || !h.includes(0)) && !/<\?php/i.test(h.toString('latin1'));

const group = (extensions: string, test: Test): [string, Test][] => extensions.split(' ').map((extension) => [extension, test]);

/** Lo que recibe WhatsApp, con la forma de reconocer su contenido. */
const ALLOWED = new Map<string, Test>([
  ...group('jpg jpeg png gif webp', image),
  ...group('mp4 3gp mov m4v webm avi mkv mp3 m4a aac ogg oga opus amr wav weba flac', media),
  ...group('pdf', (h) => h.includes('%PDF-')),
  ...group('docx xlsx pptx', zip),
  ...group('doc xls ppt', office),
  ...group('txt csv', plain),
]);
const EXECUTABLE = /^(php\d?|phtml|phar|pht|jspx?|aspx?|ashx|cgi|pl|py|rb|sh|bash|exe|dll|bat|cmd|com|msi|ps1|vbs|jar|war|m?js|x?html?|shtml|svg|htaccess)$/;

/** Extensión de una imagen según su contenido, o null si no es una imagen permitida. */
const imageExtension = (h: Buffer): string | null => {
  if (starts(h, 0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (starts(h, 0xff, 0xd8, 0xff)) return 'jpg';
  if (ascii(h, 0, 'GIF8')) return 'gif';
  return ascii(h, 0, 'RIFF') && ascii(h, 8, 'WEBP') ? 'webp' : null;
};

/**
 * Una imagen comprimida en el navegador llega como "blob", sin extensión: se le pone la de su contenido.
 * Rechaza un archivo por su extensión (lista blanca) o porque su contenido no es de ese tipo. No mira el tipo declarado. */
export function checkFile(file: { originalname?: string; buffer: Buffer }): void {
  if (file.buffer?.length && !(file.originalname ?? '').includes('.')) {
    const detected = imageExtension(file.buffer.subarray(0, 16));
    if (detected) file.originalname = `${file.originalname?.trim() || 'imagen'}.${detected}`;
  }
  const parts = (file.originalname ?? '').trim().toLowerCase().split('.');
  const extension = parts.length > 1 ? parts[parts.length - 1] : '';
  const test = ALLOWED.get(extension);
  if (!test) throw new BadRequest(`Tipo de archivo no permitido${extension ? `: .${extension}` : ''}`);
  if (parts.slice(1).some((part) => EXECUTABLE.test(part.trim()))) throw new BadRequest('Nombre de archivo no permitido');
  if (!file.buffer?.length || !test(file.buffer.subarray(0, 1024))) {
    throw new BadRequest(`El contenido del archivo no corresponde a .${extension}`);
  }
}
