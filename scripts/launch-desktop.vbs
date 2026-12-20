' Starts J.A.R.V.I.S. with NO console window (double-click this, or use the shortcut that `npm run desktop:shortcut` makes).
' It only runs scripts\launch-desktop.mjs hidden and shows a message if that fails.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
shell.CurrentDirectory = root

If Not fso.FolderExists(root & "\node_modules") Then
  MsgBox "JARVIS er ikke installeret endnu." & vbCrLf & "Dobbeltklik paa start.bat en enkelt gang (den henter det, der skal bruges).", 48, "J.A.R.V.I.S."
  WScript.Quit 1
End If

code = shell.Run("cmd /c node scripts\launch-desktop.mjs", 0, True)
If code <> 0 Then
  MsgBox "JARVIS kunne ikke starte." & vbCrLf & "Er Node.js installeret? Ellers staar der hvorfor i launch-error.log i JARVIS-mappen.", 16, "J.A.R.V.I.S."
End If
