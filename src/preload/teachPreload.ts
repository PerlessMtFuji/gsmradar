import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type TeachApi } from '../shared/api';

// The wizard panel gets only these two calls; the store page next to it gets no preload at all.
const teach: TeachApi = {
  onState: (cb) => {
    ipcRenderer.on(CHANNELS.teachState, (_event, s) => cb(s));
  },
  send: (e) => ipcRenderer.invoke(CHANNELS.teachSend, e),
};

contextBridge.exposeInMainWorld('teach', teach);
