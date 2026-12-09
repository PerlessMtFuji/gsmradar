import { contextBridge, ipcRenderer } from 'electron';
import { type Api, CHANNELS } from '../shared/api';

const api: Api = {
  search: (query) => ipcRenderer.invoke(CHANNELS.search, query),
  onStoreUpdate: (cb) => {
    ipcRenderer.on(CHANNELS.storeUpdate, (_event, update) => cb(update));
  },
  getStores: () => ipcRenderer.invoke(CHANNELS.getStores),
  onStoresChanged: (cb) => {
    ipcRenderer.on(CHANNELS.storesChanged, (_event, stores) => cb(stores));
  },
  getSettings: () => ipcRenderer.invoke(CHANNELS.getSettings),
  setSettings: (s) => ipcRenderer.invoke(CHANNELS.setSettings, s),
  getLexicon: () => ipcRenderer.invoke(CHANNELS.getLexicon),
  openStore: (storeId, url) => ipcRenderer.invoke(CHANNELS.openStore, storeId, url),
  clearSession: (storeId) => ipcRenderer.invoke(CHANNELS.clearSession, storeId),
  openLexiconFile: () => ipcRenderer.invoke(CHANNELS.openLexiconFile),
};

contextBridge.exposeInMainWorld('api', api);
