' Liga/desliga o agente do Amorim IA (oculto). Mostra so um aviso.
Set svc = GetObject("winmgmts:\\.\root\cimv2")
Set procs = svc.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE CommandLine LIKE '%supervisor_oculto.py%' OR CommandLine LIKE '%agente_pc.py%'")
achou = False
For Each p In procs
  achou = True
Next
If achou Then
  ' Mata supervisor primeiro pra ele nao religar o agente
  For Each p In svc.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE CommandLine LIKE '%supervisor_oculto.py%'")
    p.Terminate
  Next
  For Each p In svc.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE CommandLine LIKE '%agente_pc.py%'")
    p.Terminate
  Next
  MsgBox "Amorim IA no PC: DESLIGADO." & vbCrLf & "Clique de novo neste atalho pra ligar.", vbInformation, "Amorim IA"
Else
  Set sh = CreateObject("WScript.Shell")
  sh.Run "wscript.exe ""C:\Users\georg\amorim-pc\iniciar-oculto.vbs""", 0, False
  MsgBox "Amorim IA no PC: LIGANDO (oculto, sem janela)." & vbCrLf & "Clique de novo neste atalho pra desligar.", vbInformation, "Amorim IA"
End If
