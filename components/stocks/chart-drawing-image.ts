const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_DATA_LENGTH = 180_000;
const MAX_EDGE = 704;

// Only locally decoded and re-encoded raster data is persisted. Never fetch a stored URL.
export type DrawingImage = { src: string; width: number; height: number };
export function isDrawingImage(value: unknown): value is DrawingImage {
    if (!value || typeof value !== 'object') return false;
    const {src,width,height} = value as Partial<DrawingImage>;
    const dimension = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= MAX_EDGE;
    return dimension(width) && dimension(height) && typeof src === 'string' && src.length <= MAX_DATA_LENGTH
        && /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(src);
}

export async function prepareDrawingImage(file: File): Promise<DrawingImage> {
    if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new Error('Choose a PNG, JPEG or WebP image up to 8 MB.');
    const header = new Uint8Array(await file.slice(0,12).arrayBuffer());
    const matches = (offset: number, bytes: number[]) => bytes.every((byte,i) => header[i+offset] === byte);
    if (!(matches(0,[137,80,78,71,13,10,26,10]) || matches(0,[255,216,255])
        || (matches(0,[82,73,70,70]) && matches(8,[87,69,66,80])))) throw new Error('Choose a PNG, JPEG or WebP image.');
    const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Could not read this image.'); });
    try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not prepare this image.');
        for (const edge of [MAX_EDGE,480,320,200,128]) {
            const ratio = Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
            canvas.width = Math.max(1,Math.round(bitmap.width*ratio));
            canvas.height = Math.max(1,Math.round(bitmap.height*ratio));
            ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
            const image = {src:canvas.toDataURL('image/webp',.84),width:canvas.width,height:canvas.height};
            if (isDrawingImage(image)) return image;
        }
        throw new Error('Could not make this image small enough.');
    } finally {
        bitmap.close();
    }
}
