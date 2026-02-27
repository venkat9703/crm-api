const express = require("express");
const http = require("http");
const mongoose = require("mongoose");
const cors = require("cors");
const { Server } = require("socket.io");
const app = express();
const server = http.createServer(app);
const jwt = require('jsonwebtoken');

app.use(express.json());
app.use(cors());


mongoose.connect("mongodb://127.0.0.1:27017/Users")
    .then(() => console.log("MongoDB Connected"))
    .catch(err => console.log(" MongoDB Error:", err));

const customerSchema = new mongoose.Schema({
    userId: Number,
    name: String,
    phoneNumber: String,
    creditCards: [{ cardNumber: String, type: String }],
    connectionCount: { type: Number, default: 0 },
    lastCallDate: { type: Date },
    lastCallStatus: { type: String, default: 'None' },
    missedCallMessage: { type: String, default: '' },
    lastCallBy: { type: String, default: '' }
}, { strict: false, collection: 'CustomersList' });
const Customer = mongoose.model("Customer", customerSchema);



const userSchema = new mongoose.Schema({
    name: String,
    age: Number,
    email: String,
    city: String,
    role: String,
    password: { type: String, select: true }
}, { collection: 'UserList' });
const User = mongoose.models.User || mongoose.model("User", userSchema);




app.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await User.findOne({ email, password });

        if (!user) {
            return res.status(401).json({ success: false, message: "Invalid email or password" });
        }

        const token = jwt.sign(
            { id: user._id, role: user.role },
            "sjuhu39jsho20",
            { expiresIn: "1h" }
        );

        res.json({
            success: true,
            token,
            user: { name: user.name, role: user.role, email: user.email }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get("/users", async (req, res) => {
    try {
        const users = await User.find().lean();
        res.json({ success: true, users: users });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});


app.get("/customers", async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const skip = (page - 1) * limit;

        const data = await Customer.find().skip(skip).limit(limit).lean();
        const total = await Customer.countDocuments();

        const customers = data.map(c => ({
            ...c,
            lastCallStatus: c.lastCallStatus || 'None',
            missedCallMessage: c.missedCallMessage || '',
            creditCards: c.creditCards || []
        }));

        res.json({ customers, total, page, pages: Math.ceil(total / limit) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


const io = new Server(server, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
    transports: ['websocket', 'polling']
});

const activeTimeouts = new Map();

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    socket.on('dialCustomer', async (data) => {
        try {
            const { userId, agentName } = data;

            const customer = await Customer.findOne({ userId: parseInt(userId) }).lean();
            if (!customer) return socket.emit('error', 'User not found');
            const updatedRinging = await Customer.findOneAndUpdate(
                { userId },
                { lastCallDate: new Date(), lastCallBy: agentName || 'Unknown' },
                { new: true }
            ).lean();

            socket.emit('statusUpdate', { status: 'Ringing', customer: updatedRinging });

            if (activeTimeouts.has(socket.id)) clearTimeout(activeTimeouts.get(socket.id));

            const timeoutId = setTimeout(async () => {
                const missedMsg = "We tried but not picking the phone.";
                const updated = await Customer.findOneAndUpdate(
                    { userId },
                    { lastCallStatus: 'Missed', missedCallMessage: missedMsg },
                    { new: true }
                ).lean();
                socket.emit('statusUpdate', { status: 'Missed', customer: updated });
                activeTimeouts.delete(socket.id);
            }, 7000);

            activeTimeouts.set(socket.id, timeoutId);
        } catch (err) { console.error(err); }
    });

    socket.on('acceptCall', async (userId) => {
        try {
            if (activeTimeouts.has(socket.id)) {
                clearTimeout(activeTimeouts.get(socket.id));
                activeTimeouts.delete(socket.id);
            }
            const updated = await Customer.findOneAndUpdate(
                { userId: parseInt(userId) },
                { $inc: { connectionCount: 1 }, lastCallStatus: 'Connected', missedCallMessage: '' },
                { new: true }
            ).lean();
            socket.emit('statusUpdate', { status: 'Connected', customer: updated });
        } catch (err) { console.error(err); }
    });

    socket.on('disconnect', () => {
        if (activeTimeouts.has(socket.id)) clearTimeout(activeTimeouts.get(socket.id));
        activeTimeouts.delete(socket.id);
    });
});

server.listen(5000, () => console.log(`Server running on port 5000`));
