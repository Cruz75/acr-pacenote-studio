# Tests

Run them with the game closed. They use fake folders, never the real game or your data.

| Test | What it checks | Run |
|---|---|---|
| `installer.ps1` | Setup on fake game folders (needs Inno Setup 6) | `powershell -ExecutionPolicy Bypass -File installer.ps1` |
| `migrazione.ps1` | Data of earlier versions is recovered | `powershell -ExecutionPolicy Bypass -File migrazione.ps1` |
| `pulsanti.ps1` | Device buttons with the real DLL | `powershell -ExecutionPolicy Bypass -File pulsanti.ps1 -Auto` |
| `rete.ps1` | Web sites and devices without the code are refused by the server (also uses Edge) | `powershell -ExecutionPolicy Bypass -File rete.ps1` |
| `core_lua.cjs` | Lua engine with a simulated UE4SS (needs Node and `wasmoon`) | `node core_lua.cjs <Scripts folder> <folder with node_modules>` |

Output messages are in Italian.
