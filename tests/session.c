// Foreground PTY fixture. Only the exact test commands are allowed.
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <termios.h>
#include <string.h>

int main(int argc, char **argv) {
    char input[4096], expected[4096], token[33]={0};
    if (argc==2 && !strcmp(argv[1],"manual")) {
        struct termios original, hidden;
        tcgetattr(0,&original);
        hidden=original;
        hidden.c_lflag &= ~ECHO;
        tcsetattr(0,TCSANOW,&hidden);
        printf("Password: ");
        fflush(stdout);
        if (!fgets(input,sizeof(input),stdin)) return 1;
        tcsetattr(0,TCSANOW,&original);
        printf("\nmanual@server:~$ ");
        fflush(stdout);
        if (!fgets(input,sizeof(input),stdin)||strcmp(input,"check-one\n")) return 2;
        puts("slow-start");
        fflush(stdout);
        usleep(500000);
        puts("slow-finish");
        printf("manual@server:/tmp$ ");
        fflush(stdout);
        if (!fgets(input,sizeof(input),stdin)||strcmp(input,"check-two\n")) return 3;
        printf("second-response\nmanual@server:/tmp$ ");
        fflush(stdout);
        if (!fgets(input,sizeof(input),stdin)||strcmp(input,"ignored\n")) return 4;
        printf("should-not-send\nmanual@server:/tmp$ ");
        fflush(stdout);
        return fgets(input,sizeof(input),stdin)?0:5;
    }
    printf("test@remote:~$ ");
    fflush(stdout);
    if (!fgets(input, sizeof(input), stdin)) return 1;
    if (strcmp(input, "printf \"agent-%d\\n\" 74\n") == 0) {
        puts("fixture-ok");
        return 0;
    }
    if (sscanf(input,"command printf '\\033]778;%32[0123456789abcdef]",token)!=1 || strlen(token)!=32) return 2;
    snprintf(expected,sizeof(expected),"command printf '\\033]778;%s;begin\\007'; eval 'printf \"agent-%%d\\n\" 74'; command printf '\\033]778;%s;%%s\\007' \"$?\"\n",token,token);
    if (strcmp(input,expected)!=0) return 3;
    if (system(expected)!=0) return 4;
    puts("after-marker");
    return 0;
}
