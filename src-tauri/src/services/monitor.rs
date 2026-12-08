use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use sysinfo::{Disks, Networks, Pid, ProcessesToUpdate, Signal, System};

use crate::error::{AppError, AppResult};
use crate::models::{DiskInfo, ProcessInfo, SystemSnapshot};

const SAMPLE_INTERVAL: Duration = Duration::from_secs(2);
const DISK_REFRESH: Duration = Duration::from_secs(15);

const PROTECTED_PROCESSES: [&str; 30] = [
    "system",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "fontdrvhost.exe",
    "dwm.exe",
    "explorer.exe",
    "taskhostw.exe",
    "sihost.exe",
    "ctfmon.exe",
    "msmpeng.exe",
    "nissrv.exe",
    "securityhealthservice.exe",
    "securityhealthsystray.exe",
    "audiodg.exe",
    "spoolsv.exe",
    "searchindexer.exe",
    "shellexperiencehost.exe",
    "startmenuexperiencehost.exe",
    "textinputhost.exe",
    "runtimebroker.exe",
    "applicationframehost.exe",
    "tagos-studio.exe",
    "memory compression",
    "system idle process",
];

pub struct Monitor {
    system: Mutex<System>,
    networks: Mutex<Networks>,
    disks: Mutex<Disks>,
    disk_refreshed: Mutex<Instant>,
    net_totals: Mutex<(u64, u64, Instant)>,
    snapshot: RwLock<SystemSnapshot>,
}

impl Monitor {
    pub fn start() -> Arc<Self> {
        let monitor = Arc::new(Self {
            system: Mutex::new(System::new()),
            networks: Mutex::new(Networks::new_with_refreshed_list()),
            disks: Mutex::new(Disks::new_with_refreshed_list()),
            disk_refreshed: Mutex::new(Instant::now()),
            net_totals: Mutex::new((0, 0, Instant::now())),
            snapshot: RwLock::new(SystemSnapshot {
                cpu_usage: 0.0,
                cpu_cores: 0,
                cpu_name: String::new(),
                total_memory: 0,
                used_memory: 0,
                total_swap: 0,
                used_swap: 0,
                disks: Vec::new(),
                uptime_secs: 0,
                network_rx_bps: 0,
                network_tx_bps: 0,
                process_count: 0,
                host_name: System::host_name().unwrap_or_default(),
                os_name: System::name().unwrap_or_else(|| "Windows".to_string()),
                os_version: System::os_version().unwrap_or_default(),
                sampled_at: crate::db::now_iso(),
            }),
        });
        let worker = monitor.clone();
        std::thread::Builder::new()
            .name("tagos-system-monitor".to_string())
            .spawn(move || {
                std::thread::sleep(Duration::from_millis(700));
                loop {
                    worker.sample();
                    std::thread::sleep(SAMPLE_INTERVAL);
                }
            })
            .expect("failed to start system monitor");
        monitor
    }

    fn sample(&self) {
        let (cpu_usage, cpu_cores, cpu_name, total_memory, used_memory, total_swap, used_swap, process_count) = {
            let mut system = self.system.lock().unwrap_or_else(|e| e.into_inner());
            system.refresh_cpu_usage();
            system.refresh_memory();
            system.refresh_processes(ProcessesToUpdate::All, true);
            let cpu_usage = system.global_cpu_usage();
            let cpu_cores = system.cpus().len();
            let cpu_name = system
                .cpus()
                .first()
                .map(|cpu| cpu.brand().to_string())
                .unwrap_or_default();
            (
                cpu_usage,
                cpu_cores,
                cpu_name,
                system.total_memory(),
                system.used_memory(),
                system.total_swap(),
                system.used_swap(),
                system.processes().len(),
            )
        };

        let should_refresh_disks = {
            let last = self.disk_refreshed.lock().unwrap_or_else(|e| e.into_inner());
            last.elapsed() > DISK_REFRESH
        };
        let disks = {
            let mut disks = self.disks.lock().unwrap_or_else(|e| e.into_inner());
            if should_refresh_disks {
                disks.refresh(true);
                *self.disk_refreshed.lock().unwrap_or_else(|e| e.into_inner()) = Instant::now();
            }
            disks
                .list()
                .iter()
                .filter(|disk| disk.total_space() > 0)
                .map(|disk| DiskInfo {
                    name: disk.name().to_string_lossy().to_string(),
                    mount_point: disk.mount_point().display().to_string(),
                    total_bytes: disk.total_space(),
                    available_bytes: disk.available_space(),
                    removable: disk.is_removable(),
                })
                .collect::<Vec<_>>()
        };

        let (rx_bps, tx_bps) = {
            let mut networks = self.networks.lock().unwrap_or_else(|e| e.into_inner());
            networks.refresh(true);
            let total_rx: u64 = networks.list().values().map(|n| n.total_received()).sum();
            let total_tx: u64 = networks.list().values().map(|n| n.total_transmitted()).sum();
            let mut totals = self.net_totals.lock().unwrap_or_else(|e| e.into_inner());
            let elapsed = totals.2.elapsed().as_secs_f64().max(0.001);
            let rx = total_rx.saturating_sub(totals.0);
            let tx = total_tx.saturating_sub(totals.1);
            *totals = (total_rx, total_tx, Instant::now());
            ((rx as f64 / elapsed) as u64, (tx as f64 / elapsed) as u64)
        };

        let snapshot = SystemSnapshot {
            cpu_usage,
            cpu_cores,
            cpu_name,
            total_memory,
            used_memory,
            total_swap,
            used_swap,
            disks,
            uptime_secs: System::uptime(),
            network_rx_bps: rx_bps,
            network_tx_bps: tx_bps,
            process_count,
            host_name: System::host_name().unwrap_or_default(),
            os_name: System::name().unwrap_or_else(|| "Windows".to_string()),
            os_version: System::os_version().unwrap_or_default(),
            sampled_at: crate::db::now_iso(),
        };
        *self.snapshot.write().unwrap_or_else(|e| e.into_inner()) = snapshot;
    }

    pub fn snapshot(&self) -> SystemSnapshot {
        self.snapshot.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn processes(&self) -> Vec<ProcessInfo> {
        let current = std::process::id();
        let system = self.system.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<ProcessInfo> = system
            .processes()
            .iter()
            .map(|(pid, process)| {
                let name = process.name().to_string_lossy().to_string();
                let cmd: Vec<String> = process
                    .cmd()
                    .iter()
                    .map(|c| c.to_string_lossy().to_string())
                    .collect();
                ProcessInfo {
                    pid: pid.as_u32(),
                    name: name.clone(),
                    cpu_usage: process.cpu_usage(),
                    memory_bytes: process.memory(),
                    status: format!("{:?}", process.status()),
                    exe: process.exe().map(|p| p.display().to_string()),
                    command: if cmd.is_empty() { None } else { Some(cmd.join(" ")) },
                    start_time: process.start_time(),
                    parent: process.parent().map(|p| p.as_u32()),
                    protected: is_protected(&name, pid.as_u32(), current),
                }
            })
            .collect();
        out.sort_by(|a, b| b.memory_bytes.cmp(&a.memory_bytes));
        out
    }

    pub fn kill_process(&self, pid: u32, confirmed: bool) -> AppResult<String> {
        if !confirmed {
            return Err(AppError::forbidden("Process termination requires explicit confirmation"));
        }
        if pid <= 4 || pid == std::process::id() {
            return Err(AppError::forbidden("This process is protected"));
        }
        let system = self.system.lock().unwrap_or_else(|e| e.into_inner());
        let target = system
            .process(Pid::from_u32(pid))
            .ok_or_else(|| AppError::not_found("Process is no longer running"))?;
        let name = target.name().to_string_lossy().to_string();
        if is_protected(&name, pid, std::process::id()) {
            return Err(AppError::forbidden(format!("{} is a protected system process", name)));
        }
        let killed = target.kill_with(Signal::Kill).unwrap_or(false);
        if !killed {
            return Err(AppError::message(format!(
                "Windows denied termination of {name} (PID {pid}). It may require administrator rights."
            )));
        }
        log::warn!("process {name} (pid {pid}) terminated by user");
        Ok(format!("Terminated {name} (PID {pid})"))
    }
}

pub fn is_protected(name: &str, pid: u32, current_pid: u32) -> bool {
    if pid <= 4 || pid == current_pid {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    PROTECTED_PROCESSES.contains(&lower.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protects_critical_processes() {
        assert!(is_protected("System", 4, 9000));
        assert!(is_protected("csrss.exe", 900, 9000));
        assert!(is_protected("anything.exe", 9000, 9000));
        assert!(!is_protected("node.exe", 1234, 9000));
    }

    #[test]
    fn monitor_reports_real_hardware() {
        let monitor = Monitor {
            system: Mutex::new(System::new()),
            networks: Mutex::new(Networks::new_with_refreshed_list()),
            disks: Mutex::new(Disks::new_with_refreshed_list()),
            disk_refreshed: Mutex::new(Instant::now()),
            net_totals: Mutex::new((0, 0, Instant::now())),
            snapshot: RwLock::new(SystemSnapshot {
                cpu_usage: 0.0,
                cpu_cores: 0,
                cpu_name: String::new(),
                total_memory: 0,
                used_memory: 0,
                total_swap: 0,
                used_swap: 0,
                disks: Vec::new(),
                uptime_secs: 0,
                network_rx_bps: 0,
                network_tx_bps: 0,
                process_count: 0,
                host_name: String::new(),
                os_name: String::new(),
                os_version: String::new(),
                sampled_at: String::new(),
            }),
        };
        monitor.sample();
        let snapshot = monitor.snapshot();
        assert!(snapshot.total_memory > 0);
        assert!(snapshot.cpu_cores > 0);
        assert!(!snapshot.host_name.is_empty());
        assert!(snapshot.process_count > 0);
        assert!(!monitor.processes().is_empty());
    }
}