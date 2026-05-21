const socket = io();
let currentService = '';
let currentPriority = false;
let ticketPopupTimer = null;
let ticketCountdownInterval = null;
let issueRequestTimeout = null;

const TICKET_POPUP_DURATION_MS = 5000;
const ISSUE_TIMEOUT_MS = 12000;

const serviceNames = {
    national: { title: 'National ID', prefix: 'NID' },
    civil: { title: 'Civil Registration', prefix: 'CR' },
    other: { title: 'Other Services', prefix: 'OTH' }
};

function openSelection(service) {
    currentService = service;
    document.getElementById('selectionOverlay').style.display = 'flex';
}

function clearIssueTimeout() {
    if (issueRequestTimeout) {
        clearTimeout(issueRequestTimeout);
        issueRequestTimeout = null;
    }
}

function clearTicketPopupTimers() {
    if (ticketPopupTimer) {
        clearTimeout(ticketPopupTimer);
        ticketPopupTimer = null;
    }
    if (ticketCountdownInterval) {
        clearInterval(ticketCountdownInterval);
        ticketCountdownInterval = null;
    }
}

function closeAll() {
    clearIssueTimeout();
    clearTicketPopupTimers();
    document.querySelectorAll('.popup-overlay').forEach(el => el.style.display = 'none');
}

function showLoadingPopup() {
    const resultOverlay = document.getElementById('resultOverlay');
    const resultContent = document.getElementById('resultContent');

    resultContent.innerHTML = `
        <div class="ticket-loading-spinner">
            <i class="fas fa-circle-notch fa-spin"></i>
        </div>
        <h3 class="font-weight-bold text-white mb-2">Issuing your ticket...</h3>
        <p class="text-muted mb-0">Please wait a moment.</p>
    `;

    resultOverlay.style.display = 'flex';
}

function showErrorPopup(message) {
    const resultContent = document.getElementById('resultContent');

    resultContent.innerHTML = `
        <div class="ticket-success-icon" style="background: rgba(231, 76, 60, 0.25); border-color: rgba(231, 76, 60, 0.5);">
            <i class="fas fa-exclamation-triangle" style="color: #ff8a80;"></i>
        </div>
        <h3 class="font-weight-bold text-white mb-2">Unable to Issue Ticket</h3>
        <p class="text-muted mb-4">${message}</p>
        <button type="button" class="btn btn-ticket-done" onclick="closeAll()">Try Again</button>
    `;

    document.getElementById('resultOverlay').style.display = 'flex';
}

function startTicketCountdown(onComplete) {
    const fill = document.getElementById('ticketCountdownFill');
    const text = document.getElementById('ticketCountdownText');
    if (!fill || !text) {
        ticketPopupTimer = setTimeout(onComplete, TICKET_POPUP_DURATION_MS);
        return;
    }

    const start = Date.now();
    fill.style.width = '100%';

    ticketCountdownInterval = setInterval(() => {
        const elapsed = Date.now() - start;
        const remaining = Math.max(0, TICKET_POPUP_DURATION_MS - elapsed);
        const pct = (remaining / TICKET_POPUP_DURATION_MS) * 100;
        fill.style.width = `${pct}%`;
        text.textContent = `Closing in ${Math.ceil(remaining / 1000)} second${remaining > 1000 ? 's' : ''}...`;
    }, 100);

    ticketPopupTimer = setTimeout(() => {
        clearTicketPopupTimers();
        onComplete();
    }, TICKET_POPUP_DURATION_MS);
}

function showResult(ticketData) {
    const serviceInfo = serviceNames[ticketData.dept] || serviceNames.other;
    const resultOverlay = document.getElementById('resultOverlay');
    const resultContent = document.getElementById('resultContent');
    const laneClass = ticketData.isPriority ? 'priority' : 'regular';
    const laneLabel = ticketData.isPriority ? 'Priority Lane' : 'Regular Lane';

    clearTicketPopupTimers();

    resultContent.innerHTML = `
        <div class="ticket-success-icon">
            <i class="fas fa-check"></i>
        </div>
        <h3 class="font-weight-bold text-white mb-1">Ticket Registered!</h3>
        <p class="text-muted mb-2">${serviceInfo.title}</p>
        <span class="lane-badge ${laneClass}">${laneLabel}</span>
        <div class="ticket-receipt">
            <small class="text-muted d-block mb-1" style="color: #64748b !important;">YOUR QUEUE NUMBER</small>
            <span class="ticket-label-large">${ticketData.label}</span>
        </div>
        <p class="small text-muted mt-3 mb-0">Please wait for this number to be called on the display board.</p>
        <div class="ticket-countdown-wrap">
            <div class="ticket-countdown-bar">
                <div class="ticket-countdown-fill" id="ticketCountdownFill"></div>
            </div>
            <p class="ticket-countdown-text" id="ticketCountdownText">Closing in 5 seconds...</p>
        </div>
        <button type="button" class="btn btn-ticket-done" id="btnTicketDone">Close Now</button>
    `;

    resultOverlay.style.display = 'flex';

    document.getElementById('btnTicketDone').addEventListener('click', () => {
        clearTicketPopupTimers();
        closeAll();
        currentService = '';
        currentPriority = false;
    });

    startTicketCountdown(() => {
        closeAll();
        currentService = '';
        currentPriority = false;
    });
}

function handleTicketSuccess(ticketData) {
    clearIssueTimeout();
    showResult(ticketData);
}

function handleTicketFailure(message) {
    clearIssueTimeout();
    showErrorPopup(message);
}

async function issueTicketViaApi(dept, isPriority) {
    const response = await fetch('/api/issue-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dept, isPriority })
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
        throw new Error(data.error || 'Could not issue ticket. Please try again.');
    }

    return data.ticket;
}

function issueTicketViaSocket(dept, isPriority) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            socket.off('ticket_assigned', onSuccess);
            socket.off('ticket_error', onError);
            reject(new Error('Server did not respond. Please try again.'));
        }, ISSUE_TIMEOUT_MS);

        function onSuccess(ticket) {
            clearTimeout(timeout);
            socket.off('ticket_assigned', onSuccess);
            socket.off('ticket_error', onError);
            resolve(ticket);
        }

        function onError(err) {
            clearTimeout(timeout);
            socket.off('ticket_assigned', onSuccess);
            socket.off('ticket_error', onError);
            reject(new Error(err?.message || 'Could not issue ticket.'));
        }

        socket.once('ticket_assigned', onSuccess);
        socket.once('ticket_error', onError);
        socket.emit('issue_ticket', { dept, isPriority });
    });
}

async function requestTicket(isPriority) {
    if (!currentService) return;
    currentPriority = isPriority;

    document.getElementById('selectionOverlay').style.display = 'none';
    showLoadingPopup();

    clearIssueTimeout();
    issueRequestTimeout = setTimeout(() => {
        handleTicketFailure('Server did not respond. Make sure the queue server is running, then try again.');
    }, ISSUE_TIMEOUT_MS);

    try {
        const ticket = await issueTicketViaApi(currentService, isPriority);
        handleTicketSuccess(ticket);
    } catch (apiError) {
        try {
            if (!socket.connected) {
                await new Promise((resolve, reject) => {
                    const wait = setTimeout(() => reject(new Error('Cannot connect to queue server.')), 4000);
                    socket.once('connect', () => { clearTimeout(wait); resolve(); });
                });
            }
            const ticket = await issueTicketViaSocket(currentService, isPriority);
            handleTicketSuccess(ticket);
        } catch (socketError) {
            handleTicketFailure(socketError.message || apiError.message || 'Could not issue ticket.');
        }
    }
}

document.getElementById('btnCloseTicketPopup').addEventListener('click', () => {
    clearTicketPopupTimers();
    closeAll();
    currentService = '';
    currentPriority = false;
});

socket.on('connect_error', () => {
    console.warn('Kiosk socket connection issue — using HTTP API for tickets.');
});
