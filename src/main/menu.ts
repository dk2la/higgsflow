import { Menu, type MenuItemConstructorOptions } from 'electron'

/**
 * The menu at the top of the screen. It is the one Electron makes by itself, except for what is under Help. It is also there
 * when the window can show nothing, such as when the data does not open.
 */
export function setMenu(help: MenuItemConstructorOptions[]): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { role: 'help', submenu: help },
  ]))
}
