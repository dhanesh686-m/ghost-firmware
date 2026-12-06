# Mapping Simulated Features to Real `vcan0` / SocketCAN on RK3568 Yocto

This guide maps each simulated feature in **GHOST-FIRMWARE LAB** to real Linux SocketCAN commands on a **Rockchip RK3568** Yocto image (`can-utils`).

| Simulated UI Feature | Real Linux / SocketCAN Equivalent |
| :--- | :--- |
| **Virtual `vcan0` Stream** | `ip link add dev vcan0 type vcan && ip link set up vcan0` |
| **Normal Medical CAN-FD Stream** | `cangen vcan0 -f -g 20 -I 101 -L 16` |
| **Live `vcan0` Frame Table** | `candump vcan0 -tz` |
| **Inject UDS Spoof (`0x7FF`)** | `cansend vcan0 7FF#0210030000000000` |
| **Inject Bus-Off Flood (`0x000`)** | `cangen vcan0 -g 0 -I 000 -L 8 -D r` |
| **DBC Signal Decoding** | `cantools decode medical_canfd.dbc` (piped from `candump vcan0`) |
| **CAN-FD Bit-Timing (BRS)** | `ip link set can0 type can bitrate 500000 dbitrate 4000000 fd on` |
