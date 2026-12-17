import {onHostEvent} from "@sdk/host-api"
export const isTauri=()=>true
export const getCurrentWebview=()=>({
 onDragDropEvent:async callback=>onHostEvent("host:drag-drop",payload=>callback({payload}))
})
