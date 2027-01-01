import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HTTPError } from '../../core/http'
import type { PlexServer } from '../../core/plexAccount'
import { PlexServerAPI } from '../../core/plexServerAPI'
import { AppModel, libraryScanKey } from '../appModel'

vi.hoisted(() => vi.stubGlobal('navigator', { userAgent: 'Chrome/1', language: 'ru' }))

const first: PlexServer = {
  name: 'Plex',
  clientIdentifier: 'first',
  accessToken: 'first-token',
  owned: true,
  connections: [{ uri: 'https://first.example.test', local: false, relay: false }],
}
const second: PlexServer = {
  ...first,
  clientIdentifier: 'second',
  accessToken: 'second-token',
  connections: [{ uri: 'https://second.example.test', local: false, relay: false }],
}
const sections = [
  { key: '1', title: 'Фильмы', type: 'movie' },
  { key: '2', title: 'Фильмы', type: 'movie' },
]

async function connect(app: AppModel, server: PlexServer) {
  await app.choose(server)
  app.setSepiaServer('')
  return app.getSnapshot().api!
}

function deferredScan() {
  let accept!: () => void
  const pending = new Promise<void>((resolve) => { accept = resolve })
  return { pending, accept }
}

describe('Plex library scan state', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { userAgent: 'Chrome/1', language: 'ru' })
    vi.stubGlobal('window', { location: { protocol: 'https:' } })
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Unexpected network request'))))
    vi.spyOn(PlexServerAPI, 'firstReachable').mockImplementation(async (urls) => urls[0])
    vi.spyOn(PlexServerAPI.prototype, 'sections').mockResolvedValue(sections)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('blocks repeats in flight and for ten seconds after acceptance, per library', async () => {
    const app = new AppModel()
    const api = await connect(app, first)
    const { pending, accept } = deferredScan()
    const scan = vi.spyOn(api, 'scanLibrary').mockResolvedValue(undefined).mockReturnValueOnce(pending)
    const key = libraryScanKey(first, '1')

    const request = app.scanLibrary(api, '1')
    await app.scanLibrary(api, '1')
    expect(app.getSnapshot().libraryScans.get(key)).toEqual({ kind: 'sending' })
    await app.scanLibrary(api, '2')
    expect(scan.mock.calls).toEqual([['1'], ['2']])

    accept()
    await request
    await vi.advanceTimersByTimeAsync(9_999)
    await app.scanLibrary(api, '1')
    expect(scan).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await app.scanLibrary(api, '1')
    expect(scan.mock.calls).toEqual([['1'], ['2'], ['1']])
  })

  it('keeps scan results with the server and blocks a stale page action after switching', async () => {
    const app = new AppModel()
    const original = await connect(app, first)
    const { pending, accept } = deferredScan()
    const originalScan = vi.spyOn(original, 'scanLibrary').mockReturnValue(pending)
    const request = app.scanLibrary(original, '1')
    const current = await connect(app, second)
    const currentScan = vi.spyOn(current, 'scanLibrary').mockResolvedValue(undefined)

    await app.scanLibrary(original, '1')
    accept()
    await request
    expect(originalScan).toHaveBeenCalledTimes(1)
    expect(app.getSnapshot().libraryScans.get(libraryScanKey(second, '1'))).toBeUndefined()

    await app.scanLibrary(current, '1')
    expect(currentScan).toHaveBeenCalledExactlyOnceWith('1')
  })

  it('discards a pending response after logout and rejects guests and unknown libraries', async () => {
    const app = new AppModel()
    const original = await connect(app, first)
    const { pending, accept } = deferredScan()
    vi.spyOn(original, 'scanLibrary').mockReturnValue(pending)
    const request = app.scanLibrary(original, '1')

    app.logout()
    const guest = await connect(app, { ...first, owned: false })
    const guestScan = vi.spyOn(guest, 'scanLibrary')
    await app.scanLibrary(guest, '1')
    const owner = await connect(app, first)
    const ownerScan = vi.spyOn(owner, 'scanLibrary')
    await app.scanLibrary(owner, '9')
    accept()
    await request

    expect(guestScan).not.toHaveBeenCalled()
    expect(ownerScan).not.toHaveBeenCalled()
    expect(app.getSnapshot().libraryScans.size).toBe(0)
  })

  it.each([
    [new HTTPError(401, 'https://first.example.test/?X-Plex-Token=secret'), 'Проверьте права доступа'],
    [new HTTPError(403), 'Проверьте права доступа'],
    [new HTTPError(404), 'Откройте её заново'],
    [new HTTPError(500), 'Plex вернул ошибку'],
    [new TypeError('Failed to fetch'), 'Не удалось получить подтверждение от Plex'],
  ])('allows a manual retry after %s', async (error, message) => {
    const app = new AppModel()
    const api = await connect(app, first)
    const scan = vi.spyOn(api, 'scanLibrary').mockRejectedValueOnce(error).mockResolvedValue(undefined)

    await app.scanLibrary(api, '1')

    expect(scan).toHaveBeenCalledTimes(1)
    const state = app.getSnapshot().libraryScans.get(libraryScanKey(first, '1'))
    expect(state).toMatchObject({ kind: 'failed', message: expect.stringContaining(message) })
    expect(JSON.stringify(state)).not.toContain('example.test')

    await app.scanLibrary(api, '1')
    expect(scan).toHaveBeenCalledTimes(2)
  })
})
