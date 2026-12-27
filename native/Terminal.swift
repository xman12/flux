import Foundation

final class Terminal {
    var fd:Int32 = -1
    var pid:Int32 = -1
    var agentRoot:String?
    var source:DispatchSourceRead?
    private let writer = DispatchQueue(label:"flux.input", qos:.userInteractive)
    private var readBuffer = [UInt8](repeating:0,count:32768)
    init(_ rows:Int32,_ cols:Int32, directory:String = NSHomeDirectory(), ssh:SSHProfile? = nil, output:@escaping (String?)->Void) throws {
        var env = ProcessInfo.processInfo.environment
        let home = NSHomeDirectory()
        if ssh == nil {
            env["FLUX_ORIGINAL_DIR"] = env["ZDOTDIR"] ?? home
            // zsh may save history before .zshenv runs. Never use the signed
            // Resources directory as a writable ZDOTDIR, even during startup.
            let fm = FileManager.default
            #if TESTING
            let support = URL(fileURLWithPath:fm.currentDirectoryPath).appendingPathComponent("dist/test-home")
            #else
            let support = try fm.url(for:.applicationSupportDirectory, in:.userDomainMask,
                                     appropriateFor:nil,create:true).appendingPathComponent("Flux")
            #endif
            let shell = support.appendingPathComponent("shell")
            try fm.createDirectory(at:shell,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
            let sourceDir = Bundle.main.resourceURL!.appendingPathComponent("shell")
            for file in [".zshenv",".zprofile",".zshrc",".zlogin"] {
                try Data(contentsOf:sourceDir.appendingPathComponent(file)).write(to:shell.appendingPathComponent(file),options:.atomic)
            }
            env["ZDOTDIR"] = shell.path
        }
        env["TERM"] = "xterm-256color"
        env["TERM_PROGRAM"] = "Flux"
        env["COLORTERM"] = "truecolor"
        env["SHELL"] = "/bin/zsh"
        env["PWD"] = directory
        var strings = env.map{strdup($0.key+"="+$0.value)} + [nil]
        defer { strings.forEach{free($0)} }
        if let ssh {
            var args = try ssh.arguments().map{strdup($0)} + [nil]
            defer { args.forEach{free($0)} }
            pid = launch(&fd,rows,cols,&strings,directory,&args)
        } else {
            pid = launch(&fd,rows,cols,&strings,directory,nil)
        }
        guard pid>0 else { throw Failure("Не удалось запустить zsh") }
        let channel = DispatchSource.makeReadSource(fileDescriptor:fd,queue:.main)
        source = channel
        channel.setEventHandler { [weak self] in
            guard let self, self.fd >= 0 else {return}
            let n = read(self.fd,&self.readBuffer,self.readBuffer.count)
            if n>0 { output(Data(self.readBuffer.prefix(n)).base64EncodedString()) }
            else if n == 0 || errno != EINTR { self.stop(); output(nil) }
        }
        channel.setCancelHandler { [fd,pid] in
            close(fd)
            DispatchQueue.global().async { waitpid(pid,nil,0) }
        }
        channel.resume()
    }
    func input(_ text:String, target:Int32? = nil, completion:((Bool)->Void)? = nil) {
        let copy = fcntl(fd,F_DUPFD_CLOEXEC,0)
        guard copy >= 0 else {completion?(false);return}
        let shell = pid
        writer.async {
            var sent = false
            defer {
                close(copy)
                let ok = sent
                if let completion { DispatchQueue.main.async { completion(ok) } }
            }
            Data(text.utf8).withUnsafeBytes { bytes in
                var offset = 0
                while offset < bytes.count {
                    if let target, commandTarget(copy,shell) != target { return }
                    let n = write(copy,bytes.baseAddress!+offset,min(4096,bytes.count-offset))
                    if n<0 && errno == EINTR {continue}
                    if n<=0 {break}
                    offset += n
                }
                sent = offset == bytes.count
            }
        }
    }
    func stop() {
        guard fd >= 0 else {return}
        kill(pid,SIGHUP)
        source?.cancel()
        fd = -1
    }
    deinit {stop()}
}
