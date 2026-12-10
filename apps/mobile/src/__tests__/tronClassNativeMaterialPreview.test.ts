import { canPreviewNativeTronClassMaterial, createNativeTronClassMaterialPreview } from '../services/tronClassNativeMaterialPreview';

describe('native TronClass material preview', () => {
  it('decodes bounded text without an external page', () => {
    expect(createNativeTronClassMaterialPreview('notes.txt', {
      filename: 'notes.txt', contentType: 'text/plain', bytes: new Uint8Array([104, 105]),
    })).toEqual({ kind: 'text', text: 'hi' });
  });
  it('uses the native image view data format for matching image bytes', () => {
    expect(createNativeTronClassMaterialPreview('image.jpg', {
      filename: 'image.jpeg', contentType: 'image/jpeg', bytes: new Uint8Array([255, 216, 255, 0]),
    })).toEqual({ kind: 'image', uri: 'data:image/jpeg;base64,/9j/AA==' });
  });
  it.each(['html', 'svg', 'pdf', 'docx', 'mp4', 'exe'])('does not advertise unsupported %s preview', ext => {
    expect(canPreviewNativeTronClassMaterial('file.' + ext)).toBe(false);
  });
  it('rejects mismatched content, malformed text and oversized data', () => {
    const bytes = new Uint8Array([104, 105]);
    expect(createNativeTronClassMaterialPreview('notes.txt', { filename: 'notes.txt', contentType: 'text/html', bytes })).toBeNull();
    expect(createNativeTronClassMaterialPreview('notes.txt', { filename: 'notes.html', contentType: 'text/plain', bytes })).toBeNull();
    expect(createNativeTronClassMaterialPreview('image.jpg', { filename: 'image.jpg', contentType: 'image/jpeg', bytes })).toBeNull();
    for (const bad of [new Uint8Array([0]), new Uint8Array([255]), new Uint8Array(65537).fill(65)]) {
      expect(createNativeTronClassMaterialPreview('notes.txt', { filename: 'notes.txt', contentType: 'text/plain', bytes: bad })).toBeNull();
    }
  });
});
