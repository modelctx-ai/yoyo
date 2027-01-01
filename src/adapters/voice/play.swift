// 播放助手：从标准输入读 mp3，边收边放，放完退出 0。
// 一点声音都没放出来时退出 3，yoyo 改用 afplay 放整段；放到一半出错退出 1。
import AudioToolbox
import Foundation

/// 攒够这么多秒才开始放；放空了（合成比说话慢）也先停下，再攒这么多接着放。
let prebuffer = 0.4

func check(_ status: OSStatus, _ what: String) {
    if status != noErr { player.fail("\(what)：\(status)") }
}

final class Player {
    private var parser: AudioFileStreamID?
    private var queue: AudioQueueRef?
    private var packetSeconds = 0.0
    /// 出过声
    private var started = false
    private var running = false
    /// 排进去、还没开始放的秒数
    private var waiting = 0.0
    private var total = 0.0
    private let lock = NSLock()
    /// 排进去、还没放完的缓冲区个数；播放线程会减
    private var pending = 0
    /// 都收到了，在等放完
    private var finishing = false
    private var isFinishing: Bool {
        lock.lock()
        defer { lock.unlock() }
        return finishing
    }
    let stopped = DispatchSemaphore(value: 0)

    func fail(_ message: String) -> Never {
        fputs(message + "\n", stderr)
        exit(started ? 1 : 3)
    }

    func open() {
        let me = Unmanaged.passUnretained(self).toOpaque()
        check(AudioFileStreamOpen(me, { me, _, property, _ in
            if property == kAudioFileStreamProperty_ReadyToProducePackets {
                Unmanaged<Player>.fromOpaque(me).takeUnretainedValue().makeQueue()
            }
        }, { me, byteCount, packetCount, bytes, packets in
            Unmanaged<Player>.fromOpaque(me).takeUnretainedValue()
                .enqueue(bytes, byteCount, packets, packetCount)
        }, kAudioFileMP3Type, &parser), "打不开解析器")
    }

    func parse(_ bytes: UnsafeRawPointer, _ count: Int) {
        guard let parser else { return }
        check(AudioFileStreamParseBytes(parser, UInt32(count), bytes, []), "不是 mp3")
    }

    private func makeQueue() {
        guard let parser else { return }
        var format = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        check(AudioFileStreamGetProperty(parser, kAudioFileStreamProperty_DataFormat, &size, &format), "读不出格式")
        packetSeconds = Double(format.mFramesPerPacket) / format.mSampleRate
        let me = Unmanaged.passUnretained(self).toOpaque()
        check(AudioQueueNewOutput(&format, { me, _, _ in
            Unmanaged<Player>.fromOpaque(me!).takeUnretainedValue().played()
        }, me, nil, nil, 0, &queue), "打不开播放队列")
        check(AudioQueueAddPropertyListener(queue!, kAudioQueueProperty_IsRunning, { me, queue, _ in
            var running: UInt32 = 0
            var size = UInt32(MemoryLayout<UInt32>.size)
            AudioQueueGetProperty(queue, kAudioQueueProperty_IsRunning, &running, &size)
            let player = Unmanaged<Player>.fromOpaque(me!).takeUnretainedValue()
            if running == 0 && player.isFinishing { player.stopped.signal() }
        }, me), "盯不了播放队列")
    }

    /// 在播放线程上
    private func played() {
        lock.lock()
        pending -= 1
        lock.unlock()
    }

    private func enqueue(
        _ bytes: UnsafeRawPointer, _ byteCount: UInt32,
        _ packets: UnsafeMutablePointer<AudioStreamPacketDescription>?, _ packetCount: UInt32
    ) {
        guard let queue else { return }
        lock.lock()
        let drained = pending == 0
        pending += 1
        lock.unlock()
        if running && drained {
            // 不能只是暂停：队列的时间还在走，晚到的声音开头会被当成过去的丢掉。停掉再开，时间从头算
            check(AudioQueueStop(queue, true), "停不下来")
            running = false
            waiting = 0
        }
        var buffer: AudioQueueBufferRef?
        check(AudioQueueAllocateBuffer(queue, byteCount, &buffer), "没有缓冲区")
        // 缓冲区不单独释放：一句话几百 KB，放完进程就退了
        buffer!.pointee.mAudioData.copyMemory(from: bytes, byteCount: Int(byteCount))
        buffer!.pointee.mAudioDataByteSize = byteCount
        check(AudioQueueEnqueueBuffer(queue, buffer!, packetCount, packets), "排不进播放队列")
        let seconds = Double(packetCount) * packetSeconds
        waiting += seconds
        total += seconds
        if !running && waiting >= prebuffer { start(queue) }
    }

    private func start(_ queue: AudioQueueRef) {
        check(AudioQueueStart(queue, nil), "放不出来")
        started = true
        running = true
    }

    /// 都收到了：放完剩下的
    func finish() {
        guard let queue, total > 0 else { fail("没有声音") }
        if !running { start(queue) }
        lock.lock()
        finishing = true
        lock.unlock()
        check(AudioQueueFlush(queue), "放不完")
        check(AudioQueueStop(queue, false), "放不完")
        // 播放设备卡住时别一直占着桌宠
        _ = stopped.wait(timeout: .now() + total + 5)
    }
}

let player = Player()
player.open()
var bytes = [UInt8](repeating: 0, count: 16 * 1024)
while true {
    let count = read(STDIN_FILENO, &bytes, bytes.count)
    if count < 0 && errno == EINTR { continue }
    if count <= 0 { break }
    player.parse(bytes, count)
}
player.finish()
