// ============================================================================
// CONTROL FUNCTIONS - Điều khiển robot
// ============================================================================

// Configuration
const PRESET_POSITIONS = {
    home: { x: 0, y: 0, z: -300 },
    pick: { x: 0, y: 0, z: -400 },
    red: { x: 60, y: 100, z: -350 },
    blue: { x: -60, y: -100, z: -350 }
};

// Robot Mode: 'auto' or 'manual'
// ✅ Load mode từ localStorage hoặc mặc định là 'auto'
let robotMode = localStorage.getItem('robotMode') || 'auto';

// Initialize relay status và restore mode khi load page
document.addEventListener('DOMContentLoaded', function() {
    // ✅ Khôi phục mode từ localStorage
    if (localStorage.getItem('robotMode')) {
        const savedMode = localStorage.getItem('robotMode');
        robotMode = savedMode;
        // Update UI để hiển thị mode đúng
        setMode(savedMode, false);  // false = không log (vì đang load)
    }
    
    // Chỉ update relay status nếu đang ở chế độ thủ công
    setTimeout(() => {
        if (robotMode === 'manual' && window.updateRelayStatus) {
            updateRelayStatus(false);  // Mặc định là TẮT
        }
    }, 1000);
});

// ============================================================================
// JOG CONTROL
// ============================================================================
// ============================================================================
// MODE CONTROL
// ============================================================================
function setMode(mode, logChange = true) {
    robotMode = mode;
    
    // ✅ Lưu mode vào localStorage để persist khi reload
    localStorage.setItem('robotMode', mode);
    
    // Update UI
    const autoBtn = document.getElementById('modeAuto');
    const manualBtn = document.getElementById('modeManual');
    const autoControls = document.getElementById('autoModeControls');
    const manualControls = document.getElementById('manualModeControls');
    const currentModeSpan = document.querySelector('#currentMode span');
    
    if (mode === 'auto') {
        autoBtn.classList.add('active');
        manualBtn.classList.remove('active');
        autoControls.style.display = 'block';
        manualControls.style.display = 'none';
        currentModeSpan.textContent = 'Auto';
        
        // ✅ Không cần dừng sequence khi chuyển sang auto
        // User có thể tiếp tục sequence đang chạy
    } else {
        autoBtn.classList.remove('active');
        manualBtn.classList.add('active');
        autoControls.style.display = 'none';
        manualControls.style.display = 'block';
        currentModeSpan.textContent = 'Manual';
        
        // ✅ Luôn dừng sequence khi chuyển sang manual
        // Đảm bảo dừng mọi hoạt động auto đang chạy để user có thể điều khiển thủ công
        if (typeof robotState !== 'undefined') {
            // ✅ State strings khớp với ESP32 (xem web_server.cpp line 302-312)
            // Kiểm tra nếu robot đang ở state liên quan đến sequence (không phải INIT hoặc ERROR)
            const autoStates = ['WAITING_FOR_COLOR', 'DETECTING_COLOR', 'PICKING', 
                              'MOVING_TO_DROP', 'DROPPING', 'RETURNING_HOME', 
                              'MOVE_TO_HOME', 'HOMING'];
            if (autoStates.includes(robotState.state)) {
                stopSequence();
            }
        } else {
            // Nếu robotState chưa load, vẫn gọi stop để đảm bảo an toàn
            stopSequence();
        }
    }
    
    // Chỉ log khi user thay đổi mode (không log khi restore từ localStorage)
    if (logChange) {
        addLog('INFO', `Mode changed to: ${mode === 'auto' ? 'Auto' : 'Manual'}`);
    }
}

// ============================================================================
// JOG CONTROL
// ============================================================================
// ✅ OPTIMIZED VARIABLES for jog performance
let lastMoveTime = 0;
const MOVE_DEBOUNCE_MS = 50;  // Chỉ cho phép 1 lệnh mỗi 50ms

function jog(axis, direction) {
    // ✅ Debounce protection - tránh spam requests
    const now = Date.now();
    if (now - lastMoveTime < MOVE_DEBOUNCE_MS) {
        return;  // Bỏ qua nếu user nhấn quá nhanh
    }
    lastMoveTime = now;
    
    // ✅ Get step size with fallback
    let stepSize = parseFloat(document.getElementById('stepSize').value);
    if (isNaN(stepSize) || stepSize <= 0) {
        stepSize = 5;  // Default 5mm steps
    }
    
    const distance = stepSize * direction;
    
    // ✅ Get current position - CRITICAL FIX
    let currentPos;
    if (window.robotState && window.robotState.position) {
        currentPos = { ...window.robotState.position };
    } else {
        // ❌ KHÔNG fallback về home - get từ ESP32!
        addLog('LỖI', 'Không có thông tin vị trí hiện tại - cần refresh status');
        return;  // ✅ Dừng jog thay vì reset về home
    }
    
    // ✅ Calculate new position với limits
    let newPos = { ...currentPos };
    if (axis === 'x') {
        newPos.x = Math.max(-50, Math.min(50, currentPos.x + distance));
    } else if (axis === 'y') {
        newPos.y = Math.max(-50, Math.min(50, currentPos.y + distance));
    } else if (axis === 'z') {
        newPos.z = Math.max(-400, Math.min(-200, currentPos.z + distance));
    }
    
    // ✅ SAVE current position for potential revert
    const originalPos = window.robotState ? { ...window.robotState.position } : null;
    
    // ✅ IMMEDIATE LOCAL UPDATE cho UI responsiveness
    if (window.robotState && window.robotState.position) {
        window.robotState.position = newPos;
    }
    
    // ✅ Log jog action với hướng đúng
    addLog('THÔNG TIN', `Jog ${axis.toUpperCase()}${direction > 0 ? '+' : ''}: ${distance > 0 ? '+' : ''}${distance.toFixed(1)}mm`);
    
    // Move to new position với optimized function and position sync
    moveToAbsolutePositionOptimizedWithSync(newPos.x, newPos.y, newPos.z, originalPos);
}

// ============================================================================
// MOVE TO POSITION (From Input)
// ============================================================================
function moveToPosition() {
    const x = parseFloat(document.getElementById('posX').value);
    const y = parseFloat(document.getElementById('posY').value);
    const z = parseFloat(document.getElementById('posZ').value);
    
    if (isNaN(x) || isNaN(y) || isNaN(z)) {
        alert('Vui lòng nhập tọa độ hợp lệ');
        return;
    }
    
    moveToAbsolutePosition(x, y, z);
}

// ============================================================================
// MOVE TO ABSOLUTE POSITION
// ============================================================================
function moveToAbsolutePosition(x, y, z) {
    // ✅ Kiểm tra nếu nên dùng MQTT (remote) hoặc REST API (local)
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        // Dùng MQTT để điều khiển từ xa
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('move', { x: x, y: y, z: z });
        } else {
            console.error('sendMQTTCommand not available');
            addLog('LỖI', 'MQTT client chưa tải');
        }
        addLog('THÔNG TIN', `Đang gửi lệnh di chuyển qua MQTT: (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`);
        return;
    }
    
    // Dùng REST API cho local connection
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    // Tạo JSON body
    const body = JSON.stringify({ x: x, y: y, z: z });
    
    // Get API URL (support tunnel URL or local IP)
    let apiUrl;
    if (window.TUNNEL_URL) {
        apiUrl = `${window.TUNNEL_URL}/api/move`;
    } else if (wsServerIP) {
        apiUrl = `http://${wsServerIP}/api/move`;
    } else {
        alert('Not connected to robot');
        return;
    }
    
    // ✅ OPTIMIZED FETCH with timeout
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 2000); // 2s timeout
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: body,
        signal: controller.signal
    })
    .then(response => {
        if (response.ok) {
            addLog('THÔNG TIN', `Đang di chuyển đến (${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)})`);
        } else {
            addLog('LỖI', `Di chuyển thất bại: ${response.status}`);
        }
    })
    .catch(error => {
        if (error.name === 'AbortError') {
            addLog('LỖI', 'Lệnh di chuyển timeout');
        } else {
            addLog('LỖI', 'Không thể gửi lệnh di chuyển');
        }
    });
}

// ============================================================================
// OPTIMIZED MOVE FUNCTION cho jog (faster response)
// ============================================================================
function moveToAbsolutePositionOptimized(x, y, z) {
    // ✅ Backward compatibility - call with sync version
    moveToAbsolutePositionOptimizedWithSync(x, y, z, null);
}

// ✅ ENHANCED MOVE FUNCTION với position synchronization
function moveToAbsolutePositionOptimizedWithSync(x, y, z, originalPos) {
    // ✅ Kiểm tra MQTT first (usually faster)
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('move', { x: x, y: y, z: z });
        }
        // ✅ For MQTT, request status after short delay để ESP32 có thời gian di chuyển
        setTimeout(() => {
            if (window.requestStatus) {
                window.requestStatus();
            }
        }, 500);  // 500ms delay for movement to start
        return;
    }
    
    // ✅ Check connection
    if (!wsServerIP && !window.TUNNEL_URL) {
        // ✅ Revert local position if no connection
        if (originalPos && window.robotState) {
            window.robotState.position = originalPos;
        }
        return;
    }
    
    // ✅ Minimal JSON body
    const body = JSON.stringify({ x: x, y: y, z: z });
    
    // ✅ Get API URL
    let apiUrl;
    if (window.TUNNEL_URL) {
        apiUrl = `${window.TUNNEL_URL}/api/move`;
    } else if (wsServerIP) {
        apiUrl = `http://${wsServerIP}/api/move`;
    } else {
        // ✅ Revert if no URL
        if (originalPos && window.robotState) {
            window.robotState.position = originalPos;
        }
        return;
    }
    
    // ✅ FAST FETCH with 1s timeout for jog commands
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1000); // 1s timeout for jog
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: body,
        signal: controller.signal
    })
    .then(response => {
        if (response.ok) {
            // ✅ SUCCESS: Request fresh status sau khi move thành công
            // Đợi một chút để ESP32 bắt đầu di chuyển rồi mới request status
            setTimeout(() => {
                requestStatus();  // ✅ Sync position với ESP32
            }, 200);  // 200ms delay
        } else {
            console.error('Jog command failed:', response.status);
            // ✅ REVERT local position on failure
            if (originalPos && window.robotState) {
                window.robotState.position = originalPos;
            }
        }
    })
    .catch(error => {
        if (error.name === 'AbortError') {
            addLog('LỖI', 'Jog timeout - kiểm tra kết nối');
        } else {
            console.error('Jog error:', error.message);
        }
        // ✅ REVERT local position on error
        if (originalPos && window.robotState) {
            window.robotState.position = originalPos;
        }
    });
}

// ============================================================================
// PRESET POSITIONS
// ============================================================================
function goToPreset(presetName) {
    const pos = PRESET_POSITIONS[presetName];
    if (!pos) {
        alert('Vị trí đặt sẵn không hợp lệ');
        return;
    }
    
    moveToAbsolutePosition(pos.x, pos.y, pos.z);
    const presetNames = {
        'home': 'nhà',
        'pick': 'nhặt',
        'red': 'thả đỏ',
        'blue': 'thả xanh'
    };
    addLog('THÔNG TIN', `Đang di chuyển đến vị trí ${presetNames[presetName] || presetName}`);
}

// ============================================================================
// SEQUENCE CONTROL
// ============================================================================
function startSequence() {
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('start');
        }
        addLog('THÔNG TIN', 'Đang gửi lệnh bắt đầu qua MQTT');
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    const apiUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/start` : `http://${wsServerIP}/api/start`;
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('THÔNG TIN', 'Đã bắt đầu chuỗi');
        } else {
            addLog('LỖI', `Bắt đầu thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh bắt đầu');
    });
}

function stopSequence() {
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('stop');
        }
        addLog('THÔNG TIN', 'Đang gửi lệnh dừng qua MQTT');
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    const apiUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/stop` : `http://${wsServerIP}/api/stop`;
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('INFO', 'Sequence stopped');
            
            // ✅ Request status ngay sau khi stop để đảm bảo nhận position cuối cùng
            // Robot có thể đang di chuyển, cần đợi một chút để position được cập nhật
            setTimeout(() => {
                requestStatus();
            }, 200);  // Đợi 200ms để robot cập nhật position cuối cùng
        } else {
            addLog('ERROR', `Stop failed: ${data.error || 'Unknown error'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('ERROR', 'Cannot send stop command');
    });
}

// ============================================================================
// REQUEST STATUS - Lấy status từ robot để cập nhật position hiện tại
// ============================================================================
function requestStatus() {
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        // ✅ MQTT: ESP32 broadcast status định kỳ, nhưng khi reload page
        // cần request ngay qua REST API để nhận status hiện tại
        // Hoặc gửi command "get_status" qua MQTT nếu ESP32 hỗ trợ
        
        // Thử request qua REST API nếu có connection info
        if (window.TUNNEL_URL || wsServerIP) {
            const statusUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/status` : `http://${wsServerIP}/api/status`;
            
            fetch(statusUrl, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                }
            })
            .then(response => response.json())
            .then(data => {
                updateRobotStateFromStatus(data);
            })
            .catch(error => {
                console.error('Error requesting status via REST API:', error);
                // Nếu REST API fail, đợi ESP32 broadcast status định kỳ
            });
        }
        // Nếu không có connection info, đợi ESP32 broadcast status định kỳ
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        return;  // Chưa kết nối, không thể request
    }
    
    // ✅ Request status qua REST API (cho WebSocket hoặc REST-only connection)
    const statusUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/status` : `http://${wsServerIP}/api/status`;
    
    fetch(statusUrl, {
        method: 'GET',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        updateRobotStateFromStatus(data);
    })
    .catch(error => {
        console.error('Error requesting status:', error);
    });
}

// ============================================================================
// UPDATE ROBOT STATE FROM STATUS - Helper function để cập nhật robotState từ status data
// ============================================================================
function updateRobotStateFromStatus(data) {
    // ✅ Đánh dấu đã nhận được dữ liệu từ robot
    if (typeof window.hasReceivedDataFromRobot !== 'undefined') {
        window.hasReceivedDataFromRobot = true;
    }
    // ✅ Cũng update local variable nếu có
    if (typeof hasReceivedDataFromRobot !== 'undefined') {
        hasReceivedDataFromRobot = true;
    }
    
    // ✅ Cập nhật robotState với tất cả thông tin từ status
    if (data.robot) {
        // ✅ Cập nhật position từ ESP32 (đảm bảo copy đúng từng giá trị)
        if (data.robot.position) {
            if (data.robot.position.x !== undefined && 
                data.robot.position.y !== undefined && 
                data.robot.position.z !== undefined) {
                robotState.position = {
                    x: data.robot.position.x,
                    y: data.robot.position.y,
                    z: data.robot.position.z
                };
            }
        }
        
        if (data.robot.angles) {
            robotState.angles = data.robot.angles;
        }
        if (data.robot.state) {
            robotState.state = data.robot.state;
        }
    }
    if (data.motors) {
        robotState.motors = data.motors;
    }
    if (data.sensors && data.sensors.color) {
        robotState.color = data.sensors.color;
    }
    if (data.system) {
        robotState.system = data.system;
    }
    // UI sẽ được cập nhật tự động qua updateStatus() loop
}

function pauseSequence() {
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('pause');
        }
        addLog('THÔNG TIN', 'Đang gửi lệnh tạm dừng qua MQTT');
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    const apiUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/pause` : `http://${wsServerIP}/api/pause`;
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('THÔNG TIN', 'Đã tạm dừng chuỗi');
        } else {
            addLog('LỖI', `Tạm dừng thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh tạm dừng');
    });
}

function resumeSequence() {
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('resume');
        }
        addLog('THÔNG TIN', 'Đang gửi lệnh tiếp tục qua MQTT');
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    const apiUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/resume` : `http://${wsServerIP}/api/resume`;
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('THÔNG TIN', 'Đã tiếp tục chuỗi');
        } else {
            addLog('LỖI', `Tiếp tục thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh tiếp tục');
    });
}

// ============================================================================
// SYSTEM CONTROL
// ============================================================================
function homeRobot() {
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('home');
        }
        addLog('THÔNG TIN', 'Đang gửi lệnh về home qua MQTT');
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    // Get API URL
    let apiUrl;
    if (window.TUNNEL_URL) {
        apiUrl = `${window.TUNNEL_URL}/api/home`;
    } else {
        apiUrl = `http://${wsServerIP}/api/home`;
    }
    
    // Gửi POST request đến /api/home
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('THÔNG TIN', 'Đã bắt đầu về vị trí home');
        } else {
            addLog('LỖI', `Về home thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh về home');
    });
}

// ============================================================================
// RELAY CONTROL
// ============================================================================
function setRelay(on) {
    // Kiểm tra nếu dùng MQTT
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand(on ? 'relay_on' : 'relay_off');
            addLog('THÔNG TIN', `Đang gửi lệnh ${on ? 'bật' : 'tắt'} relay qua MQTT`);
        }
        return;
    }
    
    // Dùng REST API
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    const apiUrl = window.TUNNEL_URL ? 
        `${window.TUNNEL_URL}/api/relay` : 
        `http://${wsServerIP}/api/relay`;
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ on: on })
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            updateRelayStatus(on);
            addLog('THÔNG TIN', `Đã ${on ? 'bật' : 'tắt'} động cơ hút`);
        } else {
            addLog('LỖI', `Lỗi điều khiển relay: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh điều khiển relay');
    });
}

function updateRelayStatus(on) {
    const statusEl = document.getElementById('relayStatus');
    const onBtn = document.getElementById('relayOnBtn');
    const offBtn = document.getElementById('relayOffBtn');
    
    if (!statusEl || !onBtn || !offBtn) {
        return;  // Elements chưa có trong DOM (chế độ tự động)
    }
    
    if (on) {
        statusEl.textContent = 'BẬT';
        statusEl.className = 'relay-status-text active';
        onBtn.disabled = true;
        offBtn.disabled = false;
    } else {
        statusEl.textContent = 'TẮT';
        statusEl.className = 'relay-status-text';
        onBtn.disabled = false;
        offBtn.disabled = true;
    }
}

// Export function globally để app.js và các file khác có thể gọi
window.updateRelayStatus = updateRelayStatus;
window.requestStatus = requestStatus;  // ✅ Export để mqtt_client.js và app.js có thể gọi

// ============================================================================
// EMERGENCY STOP
// ============================================================================
function emergencyStop() {
    if (!confirm('Bạn có chắc chắn muốn dừng khẩn cấp?')) {
        return;
    }
    
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('stop');
        }
        addLog('CẢNH BÁO', 'Dừng khẩn cấp qua MQTT!');
        return;
    }
    
    if (!wsServerIP && !window.TUNNEL_URL) {
        alert('Chưa kết nối robot');
        return;
    }
    
    const apiUrl = window.TUNNEL_URL ? `${window.TUNNEL_URL}/api/stop` : `http://${wsServerIP}/api/stop`;
    
    fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        }
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('CẢNH BÁO', 'Đã kích hoạt dừng khẩn cấp!');
        } else {
            addLog('LỖI', `Dừng khẩn cấp thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh dừng khẩn cấp');
    });
}

