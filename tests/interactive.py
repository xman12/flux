"""Interactive shell with changing prompts, behind a fixed-input test channel."""
import os
import pty
import select

pid, fd = pty.fork()
if not pid:
    os.execve('/bin/bash', ['bash','--noprofile','--norc','-i'], {
        'HOME': os.path.abspath('dist/test-home'), 'PATH':'/usr/bin:/bin',
        'PS1':'test@loopback:~$ ', 'TERM':'xterm-256color',
        'PROMPT_COMMAND':'if [ "$seen" ]; then PS1="loopback ➤ "; else seen=1; fi',
        'LC_ALL':'en_US.UTF-8', 'HISTFILE':'/dev/null'
    })
try:
    while True:
        ready, _, _ = select.select([0,fd],[],[])
        for stream in ready:
            data=os.read(stream,4096)
            if not data:
                raise EOFError
            os.write(fd if stream==0 else 1,data)
except (EOFError,OSError):
    pass
finally:
    os.close(fd)
    os.waitpid(pid,0)
