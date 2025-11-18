// ============================================================================
// DASHBOARD - Hiển thị và cập nhật dashboard
// ============================================================================

// Main dashboard update logic is in app.js
// This file for additional dashboard functions

// ============================================================================
// FORMAT TIME
// ============================================================================
function formatTime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// ============================================================================
// FORMAT POSITION
// ============================================================================
function formatPosition(pos) {
    return `${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}`;
}

