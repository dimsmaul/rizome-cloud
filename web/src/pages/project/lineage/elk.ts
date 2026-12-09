import ELK from 'elkjs/lib/elk-api.js'
import ElkWorker from 'elkjs/lib/elk-worker.min.js?worker'

// Layout runs off the main thread so large schemas don't freeze the UI.
export const elk = new ELK({ workerFactory: () => new ElkWorker() })
