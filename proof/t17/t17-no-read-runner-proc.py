"""Private runner-proc denial check: open flags only, no reading or logging any key."""
import errno,os,sys
def main():
    pid=int(sys.argv[1])
    if not (pid>0 and os.getuid()>0):return 1
    for target in ("environ","fd","fd/0","mem"):
        try:fd=os.open(f"/proc/{pid}/{target}",os.O_RDONLY)
        except OSError as e:
            if e.errno not in {errno.EACCES,errno.EPERM,errno.ENOENT}:return 1
        else:os.close(fd);return 1
    # ENOENT on a closed descriptor is allowed, but live runner identity must
    # be verified separately with exact UID and PID while this probe runs.
    return 0
if __name__=="__main__":sys.exit(main())

