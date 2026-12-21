/*
 * Linux launcher for the two Studio compilers. Both the TypeScript binary and
 * the native code in Vite read files outside Node's permission model. Start
 * with no writable paths, only the compiler and its pinned inputs readable,
 * and no sockets (including Unix and the host's Docker socket). A machine
 * without the required kernel support cannot start a Studio compiler.
 *
 *   studio-compiler <read path> ... -- <absolute compiler path> <args> ...
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <link.h>
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/landlock.h>
#include <linux/seccomp.h>
#include <signal.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include <sys/auxv.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#if defined(__x86_64__)
#define STUDIO_ARCH AUDIT_ARCH_X86_64
#elif defined(__aarch64__)
#define STUDIO_ARCH AUDIT_ARCH_AARCH64
#endif

static int permit(int rules, const char *path, int executable) {
    int fd = open(path, O_PATH | O_CLOEXEC);
    if (fd < 0) return -1;
    struct stat st;
    if (fstat(fd, &st) < 0) return -1;
    struct landlock_path_beneath_attr attr = {
        .allowed_access = LANDLOCK_ACCESS_FS_READ_FILE |
                          (S_ISDIR(st.st_mode) ? LANDLOCK_ACCESS_FS_READ_DIR : 0) |
                          (executable ? LANDLOCK_ACCESS_FS_EXECUTE : 0),
        .parent_fd = fd,
    };
    int result = syscall(SYS_landlock_add_rule, rules, LANDLOCK_RULE_PATH_BENEATH, &attr, 0);
    close(fd);
    return result;
}

static int permit_loader(struct dl_phdr_info *info, size_t size, void *rules) {
    (void)size;
    if (info->dlpi_addr != getauxval(AT_BASE)) return 0;
    return permit(*(int *)rules, info->dlpi_name, 1);
}

static int restrict_paths(int n, char **paths, const char *exe) {
    int abi = syscall(SYS_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
    if (abi < 1) return -1;
    struct landlock_ruleset_attr ruleset = {
        /* All filesystem rights through ABI 1, plus refer and truncate where supported. */
        .handled_access_fs = (1ULL << (abi >= 3 ? 15 : abi == 2 ? 14 : 13)) - 1
    };
    int rules = syscall(SYS_landlock_create_ruleset, &ruleset, sizeof(ruleset.handled_access_fs), 0);
    if (rules < 0 || permit(rules, exe, 1) < 0) return -1;
    for (int i = 0; i < n; ++i) if (permit(rules, paths[i], 0) < 0) return -1;
    /* The dynamic loader and the Node binary's shared libraries. */
    if (dl_iterate_phdr(permit_loader, &rules) != 0) return -1;
    const char *system[] = { "/lib", "/lib64", "/usr/lib", "/usr/lib64", "/etc/ld.so.cache", NULL };
    for (int i = 0; system[i]; ++i) {
        if (access(system[i], F_OK) == 0 && permit(rules, system[i], 0) < 0) return -1;
    }
    if (syscall(SYS_landlock_restrict_self, rules, 0) < 0) return -1;
    close(rules);
    return 0;
}

#define DENY(n) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (n), 0, 1), \
                BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ERRNO | EPERM)

static int restrict_calls(void) {
#ifndef STUDIO_ARCH
    /* No compiler on architectures without an audited syscall table. */
    return -1;
#else
    struct sock_filter filter[] = {
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, arch)),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, STUDIO_ARCH, 1, 0),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
        BPF_STMT(BPF_LD | BPF_W | BPF_ABS, offsetof(struct seccomp_data, nr)),
#ifdef __X32_SYSCALL_BIT
        BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, __X32_SYSCALL_BIT, 0, 1),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_KILL_PROCESS),
#endif
        DENY(SYS_socket),
        DENY(SYS_connect),
#ifdef SYS_socketcall
        DENY(SYS_socketcall),
#endif
        DENY(SYS_io_uring_setup),
        DENY(SYS_ptrace),
        DENY(SYS_process_vm_readv),
        DENY(SYS_process_vm_writev),
        DENY(SYS_truncate),
        DENY(SYS_fchmod),
        DENY(SYS_fchmodat),
        DENY(SYS_fchown),
        DENY(SYS_fchownat),
        DENY(SYS_utimensat),
#ifdef SYS_chmod
        DENY(SYS_chmod),
        DENY(SYS_chown),
        DENY(SYS_lchown),
        DENY(SYS_utime),
        DENY(SYS_utimes),
#endif
#ifdef SYS_fchmodat2
        DENY(SYS_fchmodat2),
#endif
        DENY(SYS_setxattr),
        DENY(SYS_lsetxattr),
        DENY(SYS_fsetxattr),
        DENY(SYS_removexattr),
        DENY(SYS_lremovexattr),
        DENY(SYS_fremovexattr),
        BPF_STMT(BPF_RET | BPF_K, SECCOMP_RET_ALLOW),
    };
    struct sock_fprog program = { .len = sizeof(filter) / sizeof(filter[0]), .filter = filter };
    return prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &program);
#endif
}

int main(int argc, char **argv) {
    int i = 1;
    while (i < argc && strcmp(argv[i], "--") != 0) ++i;
    if (i + 1 >= argc || argv[i + 1][0] != '/') return 125;
    if (prctl(PR_SET_PDEATHSIG, SIGKILL) < 0 ||
        prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) < 0 ||
        restrict_paths(i - 1, argv + 1, argv[i + 1]) < 0 ||
        restrict_calls() < 0) return 125;
    execv(argv[i + 1], argv + i + 1);
    return 126;
}
