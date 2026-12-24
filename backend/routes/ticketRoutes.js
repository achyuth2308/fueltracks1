// ============================================================
// SUPPORT TICKETS ROUTES (/api/tickets)
// ============================================================

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { uploadTicketAttachments } = require('../middleware/ticketUpload');
const ticketController = require('../controllers/ticketController');

const router = express.Router();

// Bot-authenticated endpoint for WhatsApp AI ticket creation
router.post('/bot-create', ticketController.createBotTicket);

router.use(authenticate);

router.get('/support-agents', ticketController.listSupportAgents);
router.get('/alert-contacts', ticketController.listAlertContacts);
router.post('/alert-contacts', ticketController.createAlertContact);
router.patch('/alert-contacts/:contactId', ticketController.toggleAlertContact);
router.delete('/alert-contacts/:contactId', ticketController.deleteAlertContact);
router.get('/', ticketController.listTickets);
router.post('/', uploadTicketAttachments, ticketController.createTicket);
router.get('/:id', ticketController.getTicketById);
router.get('/:id/attachments/:attachmentId', ticketController.getAttachment);
router.post('/:id/messages', uploadTicketAttachments, ticketController.addTicketMessage);
router.patch('/:id', ticketController.updateTicket);

module.exports = router;
