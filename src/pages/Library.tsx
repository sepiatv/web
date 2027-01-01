import { useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { appModel, libraryScanKey } from '../app/appModel'
import { useApi, useApp, useLoad, useOpenItem, useWatchlistLoaded } from '../app/hooks'
import { isWatched, type PlexItem } from '../core/plexModels'
import { isLibraryScanSectionKey } from '../core/plexServerAPI'
import { PosterCard } from '../ui/cards'
import { ErrorView, Spinner } from '../ui/common'
import { MoreMenu } from '../ui/menu'

type Filter = 'all' | 'unwatched' | 'recent'

const filters: { id: Filter; title: string }[] = [
  { id: 'all', title: 'Все' },
  { id: 'unwatched', title: 'Непросмотренные' },
  { id: 'recent', title: 'Новые' },
]

/** Poster grid of a movie or TV library. */
export function Library() {
  const { key } = useParams()
  const api = useApi()
  // The list marks of library titles.
  useWatchlistLoaded()
  const { sections, server, libraryScanServerKey, libraryScans, blockedLibraryScans } = useApp()
  const open = useOpenItem()
  const section = sections.find((s) => s.key === key)
  const [filter, setFilter] = useState<Filter>('all')
  const { data, error, loading, reload } = useLoad<PlexItem[]>(
    (signal) => (section ? api.items(section, signal) : Promise.resolve([])),
    [api, section?.key],
  )

  const visible = useMemo(() => {
    const items = data ?? []
    switch (filter) {
      case 'all':
        return items
      case 'unwatched':
        return items.filter((i) => !isWatched(i))
      case 'recent':
        return [...items].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
    }
  }, [data, filter])

  if (!section) return <ErrorView message="Такой медиатеки нет." />
  const canScan = server?.owned === true && isLibraryScanSectionKey(section.key)
  const scanKey = canScan && libraryScanServerKey ? libraryScanKey(libraryScanServerKey, section.key) : undefined
  const scan = scanKey ? libraryScans.get(scanKey) : undefined
  const scanDisabled = scanKey ? blockedLibraryScans.has(scanKey) : false
  const scanMessage = scan?.kind === 'sending'
    ? 'Отправляем запрос…'
    : scan?.kind === 'accepted'
      ? 'Plex принял запрос на сканирование.'
      : scan?.message

  return (
    <div className="library page-inset">
      <div className="library-header">
        <h1>
          {section.title} {data && <span className="muted count">{visible.length}</span>}
        </h1>
        <div className="library-actions">
          {data && (
            <div className="segmented" role="tablist">
              {filters.map((f) => (
                <button key={f.id} role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'active' : ''} onClick={() => setFilter(f.id)}>
                  {f.title}
                </button>
              ))}
            </div>
          )}
          {canScan && (
            <MoreMenu actions={[{
              title: 'Сканировать файлы',
              disabled: scanDisabled,
              onSelect: () => void appModel.scanLibrary(api, section.key),
            }]} />
          )}
        </div>
      </div>
      {canScan && <p className="library-scan-status muted" role="status">{scanMessage}</p>}
      {!data && (loading ? <Spinner /> : <ErrorView message={`Не удалось загрузить «${section.title}»: ${error ?? ''}`} onRetry={reload} />)}
      {data && (
        <>
          <div className="poster-grid">
            {visible.map((item) => (
              <PosterCard key={item.ratingKey} item={item} onOpen={() => open(item)} />
            ))}
          </div>
          {visible.length === 0 && <p className="muted">Здесь пока ничего нет.</p>}
        </>
      )}
    </div>
  )
}
