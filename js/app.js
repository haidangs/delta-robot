// ============================================================================
// MINIMAL APP.JS FOR TESTING - NO MQTT, ONLY LOCAL CONNECTION
// ============================================================================

console.log('Simple app.js loaded');

// Global variables
var wsServerIP = null;
var wsConnection = null;
var connectionStatus = false;

// ✅ Robot state for jog controls
window.robotState = {
    position: { x: 0, y: 0, z: -300 },  // Default home position
    state: 'UNKNOWN',
    homed: false
};

// Auto-detect IP from current URL
function initConnection() {
    console.log('Initializing connection...');
    
    // Auto-detect ESP32 IP from window.location
    if (window.location.hostname && 
        window.location.hostname !== 'localhost' && 
        window.location.hostname !== '127.0.0.1' && 
        window.location.hostname !== '') {
        
        wsServerIP = window.location.hostname;
        console.log('Auto-detected ESP32 IP:', wsServerIP);
        
        // Connect WebSocket
        connectWebSocket();
    } else {
        console.log('Could not auto-detect IP');
        updateConnectionStatus(false, 'Could not auto-detect ESP32 IP');
    }
}

// Connect WebSocket
function connectWebSocket() {
    if (!wsServerIP) {
        console.log('No IP address');
        return;
    }
    
    const wsURL = `ws://${wsServerIP}:81`;
    console.log('Connecting to WebSocket:', wsURL);
    
    try {
        wsConnection = new WebSocket(wsURL);
        
        wsConnection.onopen = function() {
            console.log('WebSocket connected');
            connectionStatus = true;
            updateConnectionStatus(true, `Đã kết nối với ${wsServerIP}`);
            addLog('THÔNG TIN', 'WebSocket kết nối thành công');
        };
        
        wsConnection.onmessage = function(event) {
            console.log('WebSocket message:', event.data);
            
            // ✅ Parse và update robotState từ WebSocket data
            try {
                const data = JSON.parse(event.data);
                if (data.robot && data.robot.position) {
                    window.robotState.position = {
                        x: data.robot.position.x,
                        y: data.robot.position.y, 
                        z: data.robot.position.z
                    };
                    // ✅ Update position display on web
                    updatePositionDisplay(data.robot.position);
                }
                if (data.robot && data.robot.state) {
                    window.robotState.state = data.robot.state;
                }
                if (data.robot && data.robot.angles) {
                    // ✅ Update angles display
                    updateAnglesDisplay(data.robot.angles);
                }
                if (data.motors) {
                    // ✅ Update motor status
                    updateMotorDisplay(data.motors);
                }
            } catch (e) {
                console.log('Could not parse WebSocket message as JSON');
            }
        };
        
        wsConnection.onclose = function() {
            console.log('WebSocket disconnected');
            connectionStatus = false;
            updateConnectionStatus(false, 'WebSocket disconnected - attempting reconnect...');
            
            // Auto-reconnect after 3 seconds
            setTimeout(function() {
                console.log('Attempting WebSocket reconnection...');
                connectWebSocket();
            }, 3000);
        };
        
        wsConnection.onerror = function(error) {
            console.log('WebSocket error:', error);
            connectionStatus = false;
            updateConnectionStatus(false, 'WebSocket connection failed');
        };
        
    } catch (error) {
        console.log('WebSocket creation failed:', error);
        updateConnectionStatus(false, 'WebSocket creation failed');
    }
}

// Update connection status in UI
function updateConnectionStatus(connected, message) {
    console.log('Connection status:', connected, message);
    
    // Update status indicator
    const statusElement = document.getElementById('connectionStatus');
    if (statusElement) {
        statusElement.textContent = connected ? 'Đã Kết Nối' : 'Ngắt Kết Nối';
        statusElement.className = connected ? 'connected' : 'disconnected';
    }
    
    // Update IP display
    const ipElement = document.getElementById('currentIP');
    if (ipElement) {
        ipElement.textContent = connected ? `IP: ${wsServerIP}` : 'No IP';
    }
    
    // Add to event log
    addLog('THÔNG TIN', message || (connected ? 'Kết nối thành công' : 'Mất kết nối'));
}

// Simple addLog function
function addLog(type, message) {
    console.log(`[${type}] ${message}`);
    
    const logContainer = document.getElementById('eventLog');
    if (logContainer) {
        const time = new Date().toLocaleTimeString('vi-VN');
        const logItem = document.createElement('div');
        logItem.className = 'log-item';
        logItem.textContent = `[${time}] ${type}: ${message}`;
        
        // Add to top of log
        logContainer.insertBefore(logItem, logContainer.firstChild);
        
        // Keep only last 20 items
        while (logContainer.children.length > 20) {
            logContainer.removeChild(logContainer.lastChild);
        }
    }
}

// API helper function
function getAPIUrl() {
    return wsServerIP ? `http://${wsServerIP}` : null;
}

// Move function for testing
function moveToPosition() {
    const x = parseFloat(document.getElementById('posX').value) || 0;
    const y = parseFloat(document.getElementById('posY').value) || 0;
    const z = parseFloat(document.getElementById('posZ').value) || -300;
    
    console.log('Move command:', {x, y, z});
    addLog('THÔNG TIN', `Đang di chuyển đến (${x}, ${y}, ${z})`);
    
    if (!wsServerIP) {
        addLog('LỖI', 'Chưa kết nối với robot');
        return;
    }
    
    fetch(`http://${wsServerIP}/api/move`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({x, y, z})
    })
    .then(response => response.json())
    .then(data => {
        console.log('Move response:', data);
        addLog('THÔNG TIN', 'Lệnh di chuyển đã gửi');
    })
    .catch(error => {
        console.error('Move error:', error);
        addLog('LỖI', 'Lỗi khi gửi lệnh di chuyển');
    });
}

// Home function
function homeRobot() {
    console.log('Home command');
    addLog('THÔNG TIN', 'Đang về vị trí home');
    
    if (!wsServerIP) {
        addLog('LỖI', 'Chưa kết nối với robot');
        return;
    }
    
    fetch(`http://${wsServerIP}/api/home`, {
        method: 'POST'
    })
    .then(response => response.json())
    .then(data => {
        console.log('Home response:', data);
        addLog('THÔNG TIN', 'Lệnh home đã gửi');
    })
    .catch(error => {
        console.error('Home error:', error);
        addLog('LỖI', 'Lỗi khi gửi lệnh home');
    });
}

// Initialize when page loads
document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM loaded, initializing...');
    addLog('THÔNG TIN', 'Khởi tạo ứng dụng...');
    
    // ✅ Restore saved mode
    restoreMode();
    
    setTimeout(function() {
        initConnection();
    }, 1000);
});

// ✅ Update position display on web interface
function updatePositionDisplay(position) {
    // ✅ Chỉ update input fields khi user KHÔNG đang focus/edit
    const posXEl = document.getElementById('posX');
    const posYEl = document.getElementById('posY'); 
    const posZEl = document.getElementById('posZ');
    
    // Check if user is currently editing any position input
    const activeElement = document.activeElement;
    const isEditingPosition = activeElement === posXEl || activeElement === posYEl || activeElement === posZEl;
    
    if (!isEditingPosition) {
        // Safe to update input values
        if (posXEl) posXEl.value = position.x.toFixed(1);
        if (posYEl) posYEl.value = position.y.toFixed(1);
        if (posZEl) posZEl.value = position.z.toFixed(1);
    }
    
    // ✅ Always update display text (không ảnh hưởng editing)
    const posDisplayEl = document.getElementById('currentPosition');
    if (posDisplayEl) {
        posDisplayEl.textContent = `Position: (${position.x.toFixed(1)}, ${position.y.toFixed(1)}, ${position.z.toFixed(1)})`;
    }
    
    // Update separate read-only displays
    const xDisplayEl = document.getElementById('currentX');
    const yDisplayEl = document.getElementById('currentY');
    const zDisplayEl = document.getElementById('currentZ');
    
    if (xDisplayEl) xDisplayEl.textContent = position.x.toFixed(1);
    if (yDisplayEl) yDisplayEl.textContent = position.y.toFixed(1);
    if (zDisplayEl) zDisplayEl.textContent = position.z.toFixed(1);
    
    console.log('Updated position display:', position);
}

// ✅ Update angles display
function updateAnglesDisplay(angles) {
    const anglesDisplayEl = document.getElementById('currentAngles');
    if (anglesDisplayEl) {
        anglesDisplayEl.textContent = `Angles: θ₁=${angles.theta1.toFixed(1)}°, θ₂=${angles.theta2.toFixed(1)}°, θ₃=${angles.theta3.toFixed(1)}°`;
    }
    
    // Update individual angle displays if they exist
    const theta1El = document.getElementById('theta1Display');
    const theta2El = document.getElementById('theta2Display');
    const theta3El = document.getElementById('theta3Display');
    
    if (theta1El) theta1El.textContent = angles.theta1.toFixed(1) + '°';
    if (theta2El) theta2El.textContent = angles.theta2.toFixed(1) + '°';
    if (theta3El) theta3El.textContent = angles.theta3.toFixed(1) + '°';
    
    console.log('Updated angles display:', angles);
}

// ✅ Update motor status display
function updateMotorDisplay(motors) {
    motors.forEach((motor, index) => {
        const motorEl = document.getElementById(`motor${index + 1}Status`);
        if (motorEl) {
            const status = motor.homed ? 'Homed' : 'Not Homed';
            const angle = motor.angle ? motor.angle.toFixed(1) + '°' : 'N/A';
            motorEl.textContent = `Motor ${index + 1}: ${status} (${angle})`;
        }
    });
    
    console.log('Updated motor display:', motors);
}

// ✅ Update robot state display
function updateStateDisplay(state) {
    const stateEl = document.getElementById('currentState');
    if (stateEl) {
        stateEl.textContent = `State: ${state}`;
    }
}

// ✅ Mode Management với cảnh báo
var currentMode = 'auto';  // Default mode

function setMode(mode) {
    if (mode === currentMode) return;  // No change
    
    const previousMode = currentMode;
    
    // ✅ Cảnh báo khi chuyển mode
    if (mode === 'manual' && previousMode === 'auto') {
        const confirmed = confirm(
            "⚠️ CẢNH BÁO: Chuyển sang Manual Mode\n\n" +
            "• Robot sẽ DỪNG sequence tự động\n" +
            "• Bạn sẽ phải điều khiển thủ công\n" +
            "• Đảm bảo robot đã về Home position\n\n" +
            "Bạn có chắc chắn muốn chuyển sang Manual Mode?"
        );
        if (!confirmed) {
            addLog('THÔNG TIN', 'Hủy chuyển sang Manual Mode');
            return;
        }
    } else if (mode === 'auto' && previousMode === 'manual') {
        const confirmed = confirm(
            "⚠️ CẢNH BÁO: Chuyển sang Auto Mode\n\n" +
            "• Robot sẽ bắt đầu sequence tự động\n" +
            "• Điều khiển thủ công sẽ bị vô hiệu hóa\n" +
            "• Robot sẽ tự động detect và sort objects\n\n" +
            "Bạn có chắc chắn muốn chuyển sang Auto Mode?"
        );
        if (!confirmed) {
            addLog('THÔNG TIN', 'Hủy chuyển sang Auto Mode');
            return;
        }
    }
    
    // ✅ Update currentMode
    currentMode = mode;
    localStorage.setItem('robotMode', mode);  // Save mode preference
    
    // ✅ Update UI
    updateModeUI(mode);
    
    // ✅ Send mode change to ESP32
    sendModeChange(mode);
    
    // ✅ Log mode change
    addLog('THÔNG TIN', `Đã chuyển từ ${previousMode.toUpperCase()} sang ${mode.toUpperCase()} mode`);
}

function updateModeUI(mode) {
    // Update mode buttons
    const autoBtn = document.getElementById('modeAuto');
    const manualBtn = document.getElementById('modeManual');
    const modeDisplay = document.getElementById('currentMode');
    
    if (autoBtn && manualBtn) {
        autoBtn.classList.toggle('active', mode === 'auto');
        manualBtn.classList.toggle('active', mode === 'manual');
    }
    
    if (modeDisplay) {
        const modeText = mode === 'auto' ? 'Auto' : 'Manual';
        modeDisplay.innerHTML = `Mode: <span>${modeText}</span>`;
    }
    
    // Show/hide mode-specific controls
    const autoControls = document.getElementById('autoModeControls');
    const manualControls = document.getElementById('manualModeControls');
    
    if (autoControls) {
        autoControls.style.display = mode === 'auto' ? 'block' : 'none';
    }
    if (manualControls) {
        manualControls.style.display = mode === 'manual' ? 'block' : 'none';
    }
}

function sendModeChange(mode) {
    if (!wsServerIP) {
        addLog('LỖI', 'Chưa kết nối với robot - không thể thay đổi mode');
        return;
    }
    
    fetch(`http://${wsServerIP}/api/mode`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({mode: mode})
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            addLog('THÀNH CÔNG', `Mode đã được thay đổi thành ${mode.toUpperCase()}`);
        } else {
            addLog('LỖI', `Lỗi thay đổi mode: ${data.error || 'Unknown error'}`);
        }
    })
    .catch(error => {
        console.error('Mode change error:', error);
        addLog('LỗI', 'Lỗi khi gửi lệnh thay đổi mode');
    });
}

// ✅ Khôi phục mode khi load trang
function restoreMode() {
    const savedMode = localStorage.getItem('robotMode') || 'auto';
    currentMode = savedMode;
    updateModeUI(savedMode);
    addLog('THÔNG TIN', `Khôi phục mode: ${savedMode.toUpperCase()}`);
}

// Export functions globally
window.moveToPosition = moveToPosition;
window.homeRobot = homeRobot;
window.addLog = addLog;
window.getAPIUrl = getAPIUrl;
window.updatePositionDisplay = updatePositionDisplay;
window.updateAnglesDisplay = updateAnglesDisplay;
window.updateMotorDisplay = updateMotorDisplay;
window.updateStateDisplay = updateStateDisplay;
window.setMode = setMode;
window.currentMode = currentMode;

console.log('Simple app.js setup complete');