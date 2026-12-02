import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('duru', {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke('duru:call', method, args),
  onChanged: (cb: () => void) => {
    const h = () => cb();
    ipcRenderer.on('duru:changed', h);
    return () => ipcRenderer.removeListener('duru:changed', h);
  },
  onNavigate: (cb: (target: string) => void) => {
    const h = (_e: unknown, t: string) => cb(t);
    ipcRenderer.on('duru:navigate', h);
    return () => ipcRenderer.removeListener('duru:navigate', h);
  },
});
