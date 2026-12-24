/** A stored 0.3.0 Layout with every Slot and data a later Widget may add. */
export const SYNC_LAYOUT = {
  futureLayout: { kept: true },
  v: 2,
  waiting: { clock: { showDate: true, showSeconds: false }, future: { kept: true } },
  widgets: [
    { id: 'one', options: { future: true }, size: 'S', slot: 'top-left', type: 'clock' },
    { id: 'two', options: {}, slot: 'top-centre', type: 'clock' },
    { id: 'three', options: {}, size: 'L', slot: 'top-right', type: 'weather' },
    { id: 'four', options: {}, slot: 'middle-left', type: 'date' },
    { id: 'five', options: {}, slot: 'middle-centre', type: 'analog-clock' },
    { id: 'six', options: {}, slot: 'middle-right', type: 'bookmarks' },
    { id: 'seven', options: {}, slot: 'bottom-left', type: 'quick-dial' },
    { id: 'eight', options: {}, slot: 'bottom-centre', type: 'clock' },
    {
      futureWidget: { kept: true },
      id: 'nine',
      options: { opaque: ['future'] },
      size: 'L',
      slot: 'bottom-right',
      type: 'future-widget',
    },
  ],
}
