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
  loginStore: (storeId) => ipcRenderer.invoke(CHANNELS.loginStore, storeId),
  logOut: (storeId) => ipcRenderer.invoke(CHANNELS.logOut, storeId),
  setLexicon: (l) => ipcRenderer.invoke(CHANNELS.setLexicon, l),
  resetLexicon: () => ipcRenderer.invoke(CHANNELS.resetLexicon),
  addStore: () => ipcRenderer.invoke(CHANNELS.addStore),
  reteachStore: (storeId) => ipcRenderer.invoke(CHANNELS.reteachStore, storeId),
  removeStore: (storeId) => ipcRenderer.invoke(CHANNELS.removeStore, storeId),
  getAppInfo: () => ipcRenderer.invoke(CHANNELS.getAppInfo),
  onUpdateState: (cb) => {
    ipcRenderer.on(CHANNELS.updateState, (_event, state) => cb(state));
  },
  checkUpdates: () => ipcRenderer.invoke(CHANNELS.checkUpdates),
  restartToUpdate: () => ipcRenderer.invoke(CHANNELS.restartToUpdate),
  openRelease: () => ipcRenderer.invoke(CHANNELS.openRelease),
  lastDiagnostics: () => ipcRenderer.invoke(CHANNELS.lastDiagnostics),
  sendReport: (r) => ipcRenderer.invoke(CHANNELS.sendReport, r),
  countDiagnostics: () => ipcRenderer.invoke(CHANNELS.countDiagnostics),
  clearDiagnostics: () => ipcRenderer.invoke(CHANNELS.clearDiagnostics),
};

contextBridge.exposeInMainWorld('api', api);
