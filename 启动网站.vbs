' Review Assistant - double-click to start (background, no window + auto open browser)
Dim ws, fso, q, scriptDir, serverPath
Set ws = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
q = Chr(34)

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
serverPath = fso.BuildPath(scriptDir, "server.js")

ws.Run "cmd /c cd /d " & q & scriptDir & q & " && node " & q & serverPath & q, 0, False
WScript.Sleep 2000
ws.Run "http://localhost:8000", 1, False