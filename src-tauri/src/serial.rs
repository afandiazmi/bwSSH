use crate::error::{AppError, AppResult};
use crate::models::{Profile, SerialPortInfo, SessionInput};
use crate::state::{emit_data, emit_status};
use std::io::{Read, Write};
use std::time::Duration;
use tauri::AppHandle;
use tokio::sync::mpsc;

pub struct SerialContext {
    pub app: AppHandle,
    pub session_id: String,
    pub profile: Profile,
}

pub fn list_ports() -> Vec<SerialPortInfo> {
    match serialport::available_ports() {
        Ok(ports) => ports
            .into_iter()
            .map(|port| {
                let label = match &port.port_type {
                    serialport::SerialPortType::UsbPort(info) => {
                        let product = info.product.clone().unwrap_or_else(|| "USB serial".into());
                        let serial = info
                            .serial_number
                            .as_ref()
                            .map(|value| format!(" · {value}"))
                            .unwrap_or_default();
                        format!("{product}{serial}")
                    }
                    serialport::SerialPortType::BluetoothPort => "Bluetooth serial".into(),
                    serialport::SerialPortType::PciPort => "PCI serial".into(),
                    serialport::SerialPortType::Unknown => "Serial port".into(),
                };
                SerialPortInfo {
                    name: port.port_name,
                    label,
                }
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

pub async fn run(
    context: SerialContext,
    mut input_rx: mpsc::Receiver<SessionInput>,
) -> AppResult<()> {
    let SerialContext {
        app,
        session_id,
        profile,
    } = context;
    emit_status(&app, &session_id, "connecting");
    let port_name = profile
        .options
        .serial_port
        .clone()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::validation("Choose a serial port."))?;
    let options = &profile.options;
    let baud = if options.baud_rate == 0 {
        115_200
    } else {
        options.baud_rate
    };

    let mut port = serialport::new(&port_name, baud)
        .data_bits(parse_data_bits(options.data_bits))
        .parity(parse_parity(&options.parity))
        .stop_bits(parse_stop_bits(&options.stop_bits))
        .flow_control(parse_flow_control(&options.flow_control))
        .timeout(Duration::from_millis(50))
        .open()
        .map_err(|e| {
            AppError::new(
                "SERIAL_OPEN_FAILED",
                format!("Could not open {port_name} at {baud} baud: {e}"),
            )
        })?;

    let mut reader = port.try_clone().map_err(|e| {
        AppError::new(
            "SERIAL_OPEN_FAILED",
            format!("Could not read {port_name}: {e}"),
        )
    })?;

    let (output_tx, mut output_rx) = mpsc::channel::<Vec<u8>>(64);
    std::thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    if output_tx.blocking_send(buffer[..count].to_vec()).is_err() {
                        break;
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::TimedOut => continue,
                Err(_) => break,
            }
        }
    });

    emit_status(&app, &session_id, "connected");
    let mut closed_by_user = false;
    loop {
        tokio::select! {
            output = output_rx.recv() => {
                match output {
                    Some(bytes) => emit_data(&app, &session_id, &bytes),
                    None => break,
                }
            }
            input = input_rx.recv() => {
                match input {
                    None | Some(SessionInput::Close) => {
                        closed_by_user = true;
                        break;
                    }
                    Some(SessionInput::Data(bytes)) => {
                        if port.write_all(&bytes).and_then(|_| port.flush()).is_err() {
                            break;
                        }
                    }
                    Some(SessionInput::Resize { .. }) => {}
                }
            }
        }
    }
    drop(port);

    if closed_by_user {
        emit_status(&app, &session_id, "closed");
    } else {
        emit_status(&app, &session_id, "disconnected");
    }
    Ok(())
}

fn parse_data_bits(bits: u8) -> serialport::DataBits {
    match bits {
        5 => serialport::DataBits::Five,
        6 => serialport::DataBits::Six,
        7 => serialport::DataBits::Seven,
        _ => serialport::DataBits::Eight,
    }
}

fn parse_parity(value: &str) -> serialport::Parity {
    match value.to_ascii_lowercase().as_str() {
        "even" => serialport::Parity::Even,
        "odd" => serialport::Parity::Odd,
        _ => serialport::Parity::None,
    }
}

fn parse_stop_bits(value: &str) -> serialport::StopBits {
    match value {
        "2" => serialport::StopBits::Two,
        _ => serialport::StopBits::One,
    }
}

fn parse_flow_control(value: &str) -> serialport::FlowControl {
    match value.to_ascii_lowercase().as_str() {
        "hardware" => serialport::FlowControl::Hardware,
        "software" => serialport::FlowControl::Software,
        _ => serialport::FlowControl::None,
    }
}
