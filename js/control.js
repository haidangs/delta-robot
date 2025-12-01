// ============================================================================
// CONTROL FUNCTIONS - Điều khiển robot
// ============================================================================

// Configuration
// ✅ IMPORTANT: Đây là các vị trí làm việc, KHÔNG phải homing thật sự
const PRESET_POSITIONS = {
    wait: { x: 0, y: 0, z: -300 },  // ✅ FIXED: Wait Position - vị trí chờ sẵn sàng (NOT true homing)
    pick: { x: 0, y: 0, z: -480 },  // Pick Position - vị trí nhặt đồ vật
    red: { x: -120, y: 120, z: -350 },   // ✅ UPDATED: Red Drop Zone - khớp với config.h
    blue: { x: -120, y: -120, z: -350 }, // ✅ UPDATED: Blue Drop Zone - khớp với config.h
    yellow: { x: 120, y: -120, z: -350 } // ✅ UPDATED: Yellow Drop Zone - khớp với config.h
};

// Robot Mode: 'auto' or 'manual'
// ✅ SYNC WITH ESP32: Mode will be synced from ESP32 on page load
let robotMode = 'manual'; // Default fallback, will be overridden by ESP32

// ✅ SYNC MODE WITH ESP32: ESP32 is master, web is slave
async function syncModeWithESP32() {
    try {
        // Get ESP32 IP from global variable or tunnel URL
        let apiUrl;
        if (window.TUNNEL_URL) {
            apiUrl = `${window.TUNNEL_URL}/api/get-mode`;
        } else if (typeof wsServerIP !== 'undefined') {
            apiUrl = `http://${wsServerIP}/api/get-mode`;
        } else {
            console.warn('No ESP32 connection info - using default manual mode');
            setMode('manual', false);
            return;
        }
        
        const response = await fetch(apiUrl, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' }
        });
        
        const data = await response.json();
        if (data.success && data.mode) {
            console.log(`✅ Synced mode with ESP32: ${data.mode}`);
            setMode(data.mode, false); // false = don't log (initial sync)
        } else {
            console.warn('Failed to get mode from ESP32 - using manual');
            setMode('manual', false);
        }
    } catch (error) {
        console.error('Error syncing mode with ESP32:', error);
        setMode('manual', false); // Fallback to manual
    }
}

// Initialize and sync with ESP32 on page load
document.addEventListener('DOMContentLoaded', function() {
    // ✅ SYNC MODE FIRST, then initialize everything else
    syncModeWithESP32().then(() => {
        // Initialize relay status after mode is synced
        setTimeout(() => {
            if (robotMode === 'manual' && window.updateRelayStatus) {
                updateRelayStatus(false);  // Default OFF
            }
        }, 500);
    });
});

// ============================================================================
// JOG CONTROL
// ============================================================================
// ============================================================================
// MODE CONTROL
// ============================================================================
function setMode(mode, logChange = true) {
    // ✅ Get previous mode
    const previousMode = robotMode || 'manual';
    
    // Update local variables (remove localStorage dependency)
    robotMode = mode;
    
    // ✅ SYNC WITH ESP32: Send mode change to ESP32 (except during initial sync)
    if (logChange && typeof wsServerIP !== 'undefined') {
        const modeChangeData = {
            command: 'set_mode',
            mode: mode
        };
        
        // Send via WebSocket if available, or REST API
        if (window.ws && window.ws.readyState === WebSocket.OPEN) {
            window.ws.send(JSON.stringify(modeChangeData));
        } else {
            // Fallback to REST API
            const apiUrl = window.TUNNEL_URL ? 
                `${window.TUNNEL_URL}/api/set-mode` : 
                `http://${wsServerIP}/api/set-mode`;
            
            fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode: mode })
            }).catch(error => {
                console.error('Failed to sync mode with ESP32:', error);
            });
        }
    }
    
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
        
        // ✅ REMOVED: No forced homing when switching to Auto mode
        // ✅ NEW: Reset button state when mode changes
        if (logChange) {
            window.hasStartedOnce = false; // Reset start history on mode change
            console.log('🔄 Mode changed - Reset button state to START');
            
            // Update buttons immediately after mode change
            setTimeout(() => {
                if (typeof updateSequenceButtons === 'function') {
                    updateSequenceButtons();
                }
            }, 100);
        }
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
        newPos.x = Math.max(-150, Math.min(150, currentPos.x + distance)); // ✅ Expanded X: -150 to +150
    } else if (axis === 'y') {
        newPos.y = Math.max(-150, Math.min(150, currentPos.y + distance)); // ✅ Expanded Y: -150 to +150  
    } else if (axis === 'z') {
        newPos.z = Math.max(-500, Math.min(-150, currentPos.z + distance)); // ✅ Expanded Z: -500 to -150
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
    
    // ✅ FIXED: Extended timeout for complex motions
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 30000); // 30s timeout for move commands
    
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
    
    // ✅ FIXED: Extended timeout for jog commands too
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 15000); // 15s timeout for jog commands
    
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
    
    // ✅ CRITICAL FIX: Don't update position immediately - let ESP32 update it after movement
    // The issue was that we updated local position before ESP32 actually moved
    // This caused jog controls to use the preset position instead of actual position
    
    moveToAbsolutePosition(pos.x, pos.y, pos.z);
    
    // ✅ Request actual position from ESP32 after movement starts
    setTimeout(() => {
        requestStatus();  // Get real position from ESP32
    }, 500);  // Wait 500ms for movement to start
    const presetNames = {
        'wait': 'chờ',  // ✅ FIXED: Changed from 'nhà' to 'chờ' for wait position
        'pick': 'nhặt',
        'red': 'thả đỏ',
        'blue': 'thả xanh',
        'yellow': 'thả vàng'  // ✅ NEW: Yellow drop zone name
    };
    addLog('THÔNG TIN', `Đang di chuyển đến vị trí ${presetNames[presetName] || presetName}`);
}

// ============================================================================
// SEQUENCE CONTROL
// ============================================================================
function startSequence() {
    // ✅ ENHANCED: Dynamic START/RESUME based on robot state
    const isCurrentlyPaused = (window.robotState && window.robotState.state === 'PAUSED');
    const actionText = isCurrentlyPaused ? 'RESUME' : 'START';
    
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('start');
        }
        addLog('THÔNG TIN', `Đang gửi lệnh ${actionText.toLowerCase()} qua MQTT`);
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
            addLog('THÔNG TIN', `Đã ${actionText.toLowerCase()} chuỗi`);
            
            // ✅ Mark that START has been pressed (for Resume button logic)
            if (!isCurrentlyPaused) {
                window.hasStartedOnce = true;
            }
            
            // ✅ Update button states immediately
            updateSequenceButtons();
        } else {
            addLog('LỖI', `${actionText} thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', `Không thể gửi lệnh ${actionText.toLowerCase()}`);
    });
}

function stopSequence() {
    // ✅ ENHANCED: Always PAUSE (not stop completely)
    // ✅ Dùng MQTT nếu remote
    if (window.shouldUseMQTT && window.shouldUseMQTT() && window.getMQTTConnectionStatus && window.getMQTTConnectionStatus()) {
        if (window.sendMQTTCommand) {
            window.sendMQTTCommand('stop');
        }
        addLog('THÔNG TIN', 'Đang gửi lệnh tạm dừng qua MQTT');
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
            addLog('THÔNG TIN', 'Đã tạm dừng hệ thống');
            
            // ✅ Update button states immediately
            updateSequenceButtons();
            
            // ✅ Request status để cập nhật UI
            setTimeout(() => {
                requestStatus();
            }, 200);
        } else {
            addLog('LỖI', `Tạm dừng thất bại: ${data.error || 'Lỗi không xác định'}`);
        }
    })
    .catch(error => {
        console.error('Error:', error);
        addLog('LỖI', 'Không thể gửi lệnh tạm dừng');
    });
}

// ✅ NEW: Update sequence button labels and states based on robot state
function updateSequenceButtons() {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    
    if (!startBtn || !stopBtn) return; // Elements not found
    
    // ✅ Determine robot state
    const robotState = window.robotState?.state || 'UNKNOWN';
    const isWorking = window.robotState?.working || false;
    const isPaused = (robotState === 'PAUSED');
    
    // ✅ DEBUG: Log button update activity
    console.log(`🔄 Updating sequence buttons: state=${robotState}, working=${isWorking}, paused=${isPaused}`);
    
    // ✅ ENHANCED: Smart button text based on robot state and history
    const hasEverStarted = (window.hasStartedOnce === true); // Track if START was pressed before
    
    if (isPaused) {
        // System is paused - show RESUME button
        startBtn.textContent = 'Resume';
        startBtn.disabled = false;
        stopBtn.textContent = 'Pause';
        stopBtn.disabled = true; // Already paused
        console.log('✅ Buttons updated: [Resume] enabled, [Pause] disabled');
    } else if (isWorking || ['SCANNING', 'PICKING', 'MOVING_TO_DROP', 'DROPPING', 'RETURNING'].includes(robotState)) {
        // System is working - show RESUME (disabled) and PAUSE
        startBtn.textContent = 'Resume';
        startBtn.disabled = true; // Already started
        stopBtn.textContent = 'Pause';
        stopBtn.disabled = false;
        console.log('✅ Buttons updated: [Resume] disabled, [Pause] enabled');
    } else if (robotState === 'HOMING') {
        // System is homing - reset to START state
        startBtn.textContent = 'Start';
        startBtn.disabled = true; // Can't start during homing
        stopBtn.textContent = 'Pause';
        stopBtn.disabled = true;
        window.hasStartedOnce = false; // Reset start history
        console.log('✅ Buttons updated: Homing state - [Start] disabled, [Pause] disabled');
    } else {
        // System is idle
        if (hasEverStarted && robotState === 'IDLE') {
            // Has started before and now idle - show RESUME
            startBtn.textContent = 'Resume';
            startBtn.disabled = false;
            stopBtn.textContent = 'Pause';
            stopBtn.disabled = true;
            console.log('✅ Buttons updated: [Resume] enabled (idle after start), [Pause] disabled');
        } else {
            // Fresh state or never started - show START
            startBtn.textContent = 'Start';
            startBtn.disabled = false;
            stopBtn.textContent = 'Pause';
            stopBtn.disabled = true;
            console.log('✅ Buttons updated: [Start] enabled (fresh), [Pause] disabled');
        }
    }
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
        body: JSON.stringify({ state: on })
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
window.updateSequenceButtons = updateSequenceButtons;  // ✅ NEW: Export sequence button updater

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

