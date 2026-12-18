Option Explicit
' SanRenXing Hub launcher (ASCII only for maximum WSH compatibility)
Dim fso, shell, base, nodeExe, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
base = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = base

If fso.FileExists(base & "\runtime\node.exe") Then
  nodeExe = base & "\runtime\node.exe"
Else
  nodeExe = "node.exe"
End If

cmd = """" & nodeExe & """ """ & base & "\launcher.cjs"""
On Error Resume Next
shell.Run cmd, 0, False
If Err.Number <> 0 Then
  MsgBox "Failed to start SanRenXing Hub." & vbCrLf & vbCrLf & _
         "Please install Node.js 24+ (or use the release package that includes runtime\node.exe) and try again.", _
         vbExclamation, "SanRenXing Hub"
End If
