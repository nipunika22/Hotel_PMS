const express = require("express");
const router = express.Router();
const { protect, authorize } = require("../middleware/auth");
const rejectDepartmentAdmin = require("../middleware/rejectDepartmentAdmin");
const { requirePropertyAccess } = require("../middleware/propertyContext");
const financialController = require("../controllers/financialController");

router.use(protect, rejectDepartmentAdmin, authorize("admin", "finance", "manager", "super_admin"), requirePropertyAccess);

router.get("/overview", financialController.getOverview);
router.get("/transactions/export", financialController.getTransactions);
router.get("/transactions", financialController.getTransactions);
router.get("/expenses", financialController.getExpenses);
router.get("/expenses/:id", financialController.getExpense);
router.post("/expenses", financialController.createExpense);
router.put("/expenses/:id", financialController.updateExpense);
router.post("/expenses/:id/pay", financialController.markExpensePaid);

module.exports = router;
