import { nuniBffRequest, nuniPlatformRequest } from '../../services/nuniClient';

const handle = `ps_${'a'.repeat(43)}`;
const success = () => ({
  ok: true, status: 200, text: async () => '{"ok":true}',
} as Response);
const unavailable = () => ({
  ok: false, status: 503, text: async () => '{"error":{"code":"SERVICE_UNAVAILABLE"}}',
} as Response);

describe('native nuni transport replay policy', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does not replay a platform POST after a lost response', async () => {
    const fetcher = jest.spyOn(global, 'fetch')
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockResolvedValueOnce(success());
    await expect(nuniPlatformRequest('class-workspaces', handle, { title: '課程' })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not replay a platform PUT after a 503', async () => {
    const fetcher = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(success());
    await expect(nuniPlatformRequest('class-workspaces', handle, {}, undefined, 'PUT')).rejects.toMatchObject({
      status: 503,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not replay a BFF POST after a lost response', async () => {
    const fetcher = jest.spyOn(global, 'fetch')
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockResolvedValueOnce(success());
    await expect(nuniBffRequest('assistant', handle, { message: '新增行程' })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(['platform', 'bff'])('retains one retry for a %s read', async (transport) => {
    const fetcher = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(success());
    const read = transport === 'platform' ? nuniPlatformRequest : nuniBffRequest;
    await expect(read('class-workspaces', handle)).resolves.toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('retains the exact read-only snapshot POST exception', async () => {
    const fetcher = jest.spyOn(global, 'fetch')
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockResolvedValueOnce(success());
    await expect(nuniPlatformRequest('personal-imports/read', handle, { schoolId: 'pu' })).resolves.toEqual({
      ok: true,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
