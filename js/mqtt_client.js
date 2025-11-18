// ============================================================================
// MQTT CLIENT - Kết nối MQTT để điều khiển robot từ xa
// ============================================================================

// MQTT Configuration (từ config.h ESP32)
const MQTT_BROKER = 'wss://broker.hivemq.com:8884/mqtt';  // HiveMQ WebSocket port
const MQTT_DEVICE_ID = 'DeltaRobot001';  // ⚠️ Đổi thành Device ID của robot bạn!
const MQTT_COMMAND_TOPIC = `${MQTT_DEVICE_ID}/command`;
const MQTT_STATUS_TOPIC = `${MQTT_DEVICE_ID}/status`;

// MQTT Client state
let mqttClient = null;
let isMQTTConnected = false;
let useMQTT = false;  // Flag để chọn MQTT hoặc WebSocket/REST API

// ============================================================================
// INIT MQTT CLIENT
// ============================================================================
function initMQTTClient() {
    // Kiểm tra xem có nên dùng MQTT không
    // Nếu không có WebSocket connection (remote), dùng MQTT
    if (!wsConnection || wsConnection.readyState !== WebSocket.OPEN) {
        useMQTT = true;
        console.log('Using MQTT for remote control');
    } else {
        useMQTT = false;
        console.log('Using WebSocket/REST API for local control');
        return;
    }
    
    // Load MQTT.js library từ CDN nếu chưa có
    if (typeof mqtt === 'undefined') {
        const script = document.createElement('script');
        script.src = 'https://unpkg.com/mqtt@4.3.7/dist/mqtt.min.js';
        script.onload = connectMQTT;
        document.head.appendChild(script);
        console.log('Loading MQTT.js library...');
    } else {
        connectMQTT();
    }
}

// ============================================================================
// CONNECT MQTT
// ============================================================================
function connectMQTT() {
    // Kiểm tra nếu mqtt library chưa load
    if (typeof mqtt === 'undefined') {
        console.error('MQTT.js library not loaded');
        addLog('LỖI', 'Thư viện MQTT.js chưa tải. Vui lòng làm mới trang.');
        return;
    }
    
    try {
        // Generate unique client ID
        const clientId = `web_${MQTT_DEVICE_ID}_${Math.random().toString(16).substr(2, 8)}`;
        
        console.log('Connecting to MQTT broker:', MQTT_BROKER);
        console.log('Device ID:', MQTT_DEVICE_ID);
        console.log('Command Topic:', MQTT_COMMAND_TOPIC);
        console.log('Status Topic:', MQTT_STATUS_TOPIC);
        
        // Connect to MQTT broker
        mqttClient = mqtt.connect(MQTT_BROKER, {
            clientId: clientId,
            clean: true,
            reconnectPeriod: 1000,
            connectTimeout: 4000
        });
        
        // Connection event handlers
        mqttClient.on('connect', () => {
            console.log('✓ MQTT connected');
            isMQTTConnected = true;
            updateConnectionStatus(true, 'MQTT');
            
            // Subscribe to status topic
            mqttClient.subscribe(MQTT_STATUS_TOPIC, (err) => {
                if (err) {
                    console.error('Failed to subscribe:', err);
                } else {
                    console.log('✓ Subscribed to:', MQTT_STATUS_TOPIC);
                    
                    // ✅ Request status ngay sau khi subscribe để nhận status hiện tại
                    // ESP32 sẽ broadcast status định kỳ, nhưng cần request ngay khi reload
                    if (window.requestStatus) {
                        setTimeout(() => {
                            window.requestStatus();
                        }, 300);  // Đợi một chút để đảm bảo subscription hoàn tất
                    }
                }
            });
            
            addLog('INFO', 'MQTT connected');
        });
        
        mqttClient.on('message', (topic, message) => {
            if (topic === MQTT_STATUS_TOPIC) {
                try {
                    const data = JSON.parse(message.toString());
                    handleWebSocketMessage(data);  // Dùng cùng hàm để update UI
                    console.log('MQTT Status update received');
                } catch (e) {
                    console.error('Error parsing MQTT message:', e);
                }
            }
        });
        
        mqttClient.on('error', (error) => {
            console.error('MQTT error:', error);
            addLog('LỖI', `Lỗi MQTT: ${error.message}`);
            updateConnectionStatus(false, 'MQTT');
        });
        
        mqttClient.on('close', () => {
            console.log('MQTT disconnected');
            isMQTTConnected = false;
            updateConnectionStatus(false, 'MQTT');
            addLog('CẢNH BÁO', 'Đã ngắt kết nối MQTT');
            
            // ✅ Reset flag khi disconnect để hiển thị "--"
            if (typeof window.hasReceivedDataFromRobot !== 'undefined') {
                window.hasReceivedDataFromRobot = false;
            }
        });
        
        mqttClient.on('reconnect', () => {
            console.log('MQTT reconnecting...');
            addLog('THÔNG TIN', 'Đang kết nối lại MQTT...');
        });
        
    } catch (error) {
        console.error('Failed to initialize MQTT client:', error);
        addLog('LỖI', `Khởi tạo MQTT thất bại: ${error.message}`);
    }
}

// ============================================================================
// SEND MQTT COMMAND
// ============================================================================
function sendMQTTCommand(command, data = {}) {
    if (!mqttClient || !isMQTTConnected) {
        console.error('MQTT not connected');
        addLog('LỖI', 'MQTT chưa kết nối');
        return false;
    }
    
    const payload = JSON.stringify({
        command: command,
        ...data
    });
    
    mqttClient.publish(MQTT_COMMAND_TOPIC, payload, (err) => {
        if (err) {
            console.error('Failed to publish command:', err);
            addLog('LỖI', `Gửi lệnh thất bại: ${err.message}`);
        } else {
            console.log(`✓ Command sent via MQTT: ${command}`);
        }
    });
    
    return true;
}

// ============================================================================
// DISCONNECT MQTT
// ============================================================================
function disconnectMQTT() {
    if (mqttClient) {
        mqttClient.end();
        mqttClient = null;
        isMQTTConnected = false;
        console.log('MQTT disconnected');
    }
}

// ============================================================================
// CHECK IF SHOULD USE MQTT
// ============================================================================
function shouldUseMQTT() {
    // Dùng MQTT nếu:
    // 1. Không có WebSocket connection (remote)
    // 2. Hoặc user chọn dùng MQTT
    return useMQTT || (!wsConnection || wsConnection.readyState !== WebSocket.OPEN);
}

// ============================================================================
// GET CONNECTION STATUS
// ============================================================================
function getMQTTConnectionStatus() {
    return isMQTTConnected;
}

// Export functions globally
window.initMQTTClient = initMQTTClient;
window.sendMQTTCommand = sendMQTTCommand;
window.disconnectMQTT = disconnectMQTT;
window.shouldUseMQTT = shouldUseMQTT;
window.getMQTTConnectionStatus = getMQTTConnectionStatus;

// Export global variables
window.useMQTT = useMQTT;
window.MQTT_DEVICE_ID = MQTT_DEVICE_ID;  // Export Device ID

