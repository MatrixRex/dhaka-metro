// The Layers folder of the World 3D panel: a checkbox and a solo button per layer. Alt+click on a
// row is the same as its solo button.
import type { FolderApi } from 'tweakpane'
import { LAYERS, LAYER_IDS, TERRAIN, isLayerChosen, onLayersChanged, setShownLayers, type LayerId } from './layers'

export function addLayerFolder(panel: FolderApi, changed: () => void, options = { title: 'Layers', expanded: true }) {
  const folder = panel.addFolder(options)
  const model: Record<string, boolean> = { train: false }
  const read = () => {
    for (const id of LAYER_IDS) model[id] = isLayerChosen(id)
    model.terrain = TERRAIN.every(isLayerChosen)
  }
  read()
  // refresh() reports the values it changes, which must not count as clicks.
  let syncing = false
  const show = setShownLayers
  // Also for changes made from code, not only by this folder.
  const unsubscribe = onLayersChanged(() => {
    read()
    syncing = true
    folder.refresh()
    syncing = false
    changed()
  })
  folder.addButton({ title: 'All' }).on('click', () => show(() => true))
  folder.addButton({ title: 'None' }).on('click', () => show(() => false))

  const row = (key: string, label: string, ids: LayerId[]) => {
    const binding = folder.addBinding(model, key, { label })
    binding.on('change', (ev: { value: unknown }) => {
      if (!syncing) show((id) => (ids.includes(id) ? Boolean(ev.value) : isLayerChosen(id)))
    })
    const solo = () => show((id) => ids.includes(id))
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = 'Solo'
    button.title = `Show only ${label.trim()} (or Alt+click the row)`
    button.dataset.solo = key
    button.style.cssText =
      'margin-left:auto;padding:0 6px;font:inherit;font-size:10px;cursor:pointer;border:1px solid #777;border-radius:3px;background:none;color:inherit'
    button.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      solo()
    })
    const value = binding.element.querySelector<HTMLElement>('.tp-lblv_v')
    if (value) {
      value.style.display = 'flex'
      value.style.alignItems = 'center'
      value.append(button)
    }
    binding.element.addEventListener(
      'click',
      (e: MouseEvent) => {
        if (!e.altKey) return
        e.preventDefault()
        e.stopPropagation()
        solo()
      },
      true,
    )
  }

  row('terrain', 'Terrain', TERRAIN)
  for (const id of LAYER_IDS) row(id, TERRAIN.includes(id) ? '· ' + LAYERS[id] : LAYERS[id], [id])
  const train = folder.addBinding(model, 'train', { label: 'Train' })
  train.disabled = true
  train.element.title = 'not in this viewer yet'
  return unsubscribe
}
