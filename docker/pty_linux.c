// Linux-аналог native/pty.c: forkpty из libutil.h и чтение имени процесса из /proc.
#include <pty.h>
#include <unistd.h>
#include <sys/ioctl.h>
#include <fcntl.h>
#include <stdlib.h>
#include <signal.h>
#include <errno.h>
#include <sys/wait.h>
#include <stdio.h>
#include <string.h>

int launch(int *fd, int rows, int cols, char **env, const char *home) {
    struct winsize size = {rows,cols,0,0};
    int pid = forkpty(fd,NULL,NULL,&size);
    if(pid == 0) {
        signal(SIGHUP,SIG_DFL);
        signal(SIGPIPE,SIG_DFL);
        chdir(home);
        char *argv[] = {"-zsh","-i",NULL};
        execve("/bin/zsh",argv,env);
        _exit(127);
    }
    if(pid>0) fcntl(*fd,F_SETFD,FD_CLOEXEC);
    return pid;
}
void resizeTTY(int fd, int rows, int cols) {
    struct winsize size = {rows,cols,0,0};
    ioctl(fd,TIOCSWINSZ,&size);
}

// Positive values identify the original shell, negative values an SSH foreground job.
int commandTarget(int fd, int shell) {
    int group = tcgetpgrp(fd);
    if (group <= 0) return 0;
    char path[64];
    snprintf(path, sizeof(path), "/proc/%d/comm", group);
    FILE *f = fopen(path, "r");
    if (!f) return 0;
    char name[32] = {0};
    if (!fgets(name, sizeof(name), f) || name[strlen(name)-1] == '\n') fclose(f);
    else fclose(f);
    name[strcspn(name, "\n")] = 0;
    if (group == shell && strcmp(name,"zsh")==0) return group;
    if (strcmp(name,"ssh")==0) return -group;
    return 0;
}
