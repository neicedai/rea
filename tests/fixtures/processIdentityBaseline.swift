import Darwin
import Foundation

private struct BaselineReport: Encodable {
  let live_pids: [Int32]
  let identity: String?
  let failed_results: Int
  let failure: String?
}

@main
struct BaselineFixture {
  static func main() throws {
    var live = kinfo_proc()
    live.kp_proc.p_pid = 101
    live.kp_proc.p_stat = Int8(SRUN)
    live.kp_proc.p_starttime.tv_sec = 123
    live.kp_proc.p_starttime.tv_usec = 456
    var zombie = live
    zombie.kp_proc.p_pid = 102
    zombie.kp_proc.p_stat = Int8(SZOMB)
    var kernel = live
    kernel.kp_proc.p_pid = 0
    let rows = [live, zombie, kernel]
    let snapshot = readProcessSnapshot { _, output, size in
      size = rows.count * MemoryLayout<kinfo_proc>.stride
      if let output {
        rows.withUnsafeBytes { bytes in
          if let base = bytes.baseAddress {
            output.copyMemory(from: base, byteCount: bytes.count)
          }
        }
      }
      return 0
    }
    let baseline = readProcessIdentityBaseline(snapshot: snapshot)
    precondition(baseline.failure == nil)
    let denied = readProcessSnapshot { _, _, _ in
      errno = EACCES
      return -1
    }
    let failure = readProcessIdentityBaseline(snapshot: denied)
    FileHandle.standardOutput.write(try JSONEncoder().encode(BaselineReport(
      live_pids: baseline.results.map(\.pid),
      identity: baseline.results.first?.identity,
      failed_results: failure.results.count,
      failure: failure.failure
    )))
  }
}
