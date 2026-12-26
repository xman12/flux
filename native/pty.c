#include <util.h>
#include <unistd.h>
#include <sys/ioctl.h>
#include <fcntl.h>
#include <stdlib.h>
#include <signal.h>
#include <errno.h>
#include <sys/wait.h>

int launch(int *fd, int rows, int cols, char **env, const char *directory, char **ssh) {
    struct winsize size = {rows,cols,0,0};
    int pid = forkpty(fd,NULL,NULL,&size);
    if(pid == 0) {
        signal(SIGHUP,SIG_DFL);
        signal(SIGPIPE,SIG_DFL);
        if (chdir(directory) != 0) _exit(126);
        char *argv[] = {"-zsh","-i",NULL};
        if (ssh) execve("/usr/bin/ssh",ssh,env);
        else execve("/bin/zsh",argv,env);
        _exit(127);
    }
    if(pid>0) fcntl(*fd,F_SETFD,FD_CLOEXEC);
    return pid;
}
void resizeTTY(int fd, int rows, int cols) {
    struct winsize size = {rows,cols,0,0};
    ioctl(fd,TIOCSWINSZ,&size);
}

#include <libproc.h>
#include <string.h>
// Positive values identify the original shell, negative values an SSH foreground job.
int commandTarget(int fd, int shell) {
    int group = tcgetpgrp(fd);
    if (group <= 0) return 0;
    char name[PROC_PIDPATHINFO_MAXSIZE] = {0};
    if (proc_name(group,name,sizeof(name)) <= 0) return 0;
    if (group == shell && strcmp(name,"zsh")==0) return group;
    if (strcmp(name,"ssh")==0) return -group;
    return 0;
}
