const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(__dirname));

const db = new sqlite3.Database(path.join(__dirname, 'database.db'));

// CREATE TABLES
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, category TEXT, price INTEGER, cost INTEGER, stock INTEGER, img TEXT, badge TEXT, description TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, customer_name TEXT, customer_phone TEXT, customer_email TEXT, address TEXT, items TEXT, total INTEGER, payment TEXT, payment_ref TEXT, status TEXT, date TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, phone TEXT, email TEXT, first_order_date TEXT, last_order_date TEXT, total_orders INTEGER DEFAULT 0, total_spent INTEGER DEFAULT 0)`);
  db.run(`CREATE TABLE IF NOT EXISTS stock_log (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, product_name TEXT, type TEXT, qty INTEGER, cost INTEGER, stock_after INTEGER, note TEXT)`);
  db.run(`CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT UNIQUE, password TEXT, role TEXT DEFAULT 'admin', created_at TEXT)`);
  // Default admin
  db.get(`SELECT * FROM admins WHERE email=?`, ['admin@fishflowproject.com'], (err, row) => {
    if(!row) db.run(`INSERT INTO admins (name,email,password,role,created_at) VALUES (?,?,?,?,?)`, ['Jonathan','admin@fishflowproject.com','admin123','superadmin', new Date().toISOString().slice(0,10)]);
  });
  // Default products if empty
  db.get(`SELECT COUNT(*) as c FROM products`, (err,row) => {
    if(row && row.c === 0){
      const defaults = [
        ['Smoked Catfish Bucket','smoked bestseller',15000,9500,24,'images/bucket.jpg','BEST SELLER','Signature Smoked Catfish Bucket.'],
        ['Smoked Catfish - 1kg Pack','smoked',12500,8000,18,'images/smokedcatfish.jpg','SMOKED','1kg Smoked Catfish pack.'],
        ['Fresh Catfish - Table Size','fresh',8500,5000,32,'images/freshcatfish.jpg','FRESH','Fresh Catfish.'],
        ['Catfish - Premium','fresh bestseller',9500,6000,15,'images/catfish.jpg','PREMIUM','Premium Catfish.'],
        ['Titus / Mackerel - Smoked','smoked',7000,4200,8,'images/titus.jpg','SMOKED','Smoked Titus.'],
        ['Stockfish - Dried Cod','dried',18000,11500,12,'images/stockfish.jpg','DRIED','Dried Stockfish.'],
        ['Croaker - Fresh','fresh',11000,7000,20,'images/croaker.jpg','FRESH','Fresh Croaker.'],
        ['Crayfish - Dried','dried',6500,3800,5,'images/crayfish.jpg','DRIED','Dried Crayfish.'],
      ];
      defaults.forEach(p => db.run(`INSERT INTO products (name,category,price,cost,stock,img,badge,description) VALUES (?,?,?,?,?,?,?,?)`, p));
    }
  });
});

function today(){ return new Date().toISOString().slice(0,10); }

// PUBLIC
app.get('/api/products', (req,res) => { db.all(`SELECT * FROM products ORDER BY id`, (e,rows)=>res.json(rows||[])); });
app.post('/api/orders', (req,res) => {
  const {customer_name,customer_phone,customer_email,address,items,total,payment,payment_ref} = req.body;
  const id = 'FISH-' + Math.floor(1000+Math.random()*9000);
  const date = today();
  db.run(`INSERT INTO orders (id,customer_name,customer_phone,customer_email,address,items,total,payment,payment_ref,status,date) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [id,customer_name,customer_phone,customer_email,address,items,total,payment,payment_ref,'Received',date], () => {
    try{ const list = JSON.parse(items||'[]'); list.forEach(it => { db.get(`SELECT * FROM products WHERE id=?`, [it.id], (e,p) => { if(p){ const newStock = Math.max(0, p.stock - it.qty); db.run(`UPDATE products SET stock=? WHERE id=?`, [newStock, p.id]); db.run(`INSERT INTO stock_log (date,product_name,type,qty,cost,stock_after,note) VALUES (?,?,?,?,?,?,?)`, [date, p.name,'OUT', it.qty, p.cost, newStock, 'Order '+id]); } }); }); }catch(e){}
    db.get(`SELECT * FROM customers WHERE phone=?`, [customer_phone], (e,c) => {
      if(c) db.run(`UPDATE customers SET last_order_date=?, total_orders=total_orders+1, total_spent=total_spent+? WHERE phone=?`, [date, total, customer_phone]);
      else db.run(`INSERT INTO customers (name,phone,email,first_order_date,last_order_date,total_orders,total_spent) VALUES (?,?,?,?,?,?,?)`, [customer_name,customer_phone,customer_email,date,date,1,total]);
    });
    res.json({success:true, orderId:id});
  });
});
app.get('/api/track/:id', (req,res) => { db.get(`SELECT * FROM orders WHERE id=?`, [req.params.id], (e,row)=>res.json({found:!!row, order:row})); });

// ADMIN LOGIN - works with any admin you add
app.post('/api/admin/login', (req,res) => {
  const {email,password} = req.body;
  db.get(`SELECT * FROM admins WHERE email=? AND password=?`, [email,password], (e,row) => {
    if(row) res.json({success:true, name:row.name, email:row.email, role:row.role});
    else res.json({success:false});
  });
});

// ADMIN STATS / ORDERS / CUSTOMERS / STOCK
app.get('/api/admin/stats', (req,res) => {
  db.get(`SELECT COUNT(*) as totalOrders, COALESCE(SUM(total),0) as revenue FROM orders`, (e,o) => {
    db.get(`SELECT COUNT(*) as totalCustomers FROM customers`, (e2,c) => {
      db.all(`SELECT * FROM products`, (e3,prods) => {
        let stockValue=0, items=0, lowStock=0, profit=0;
        (prods||[]).forEach(p=>{ stockValue+=p.cost*p.stock; items+=p.stock; if(p.stock<=8) lowStock++; profit+=0; });
        // Profit = revenue - (cost of items sold) - simplified: use orders vs avg cost
        db.all(`SELECT * FROM stock_log WHERE type='OUT'`, (e4,logs) => {
          let costSold=0; (logs||[]).forEach(l=>costSold+=l.cost*l.qty);
          res.json({revenue:o.revenue, profit:Math.max(0, o.revenue-costSold), stockValue, totalOrders:o.totalOrders, totalCustomers:c.totalCustomers, items, lowStock});
        });
      });
    });
  });
});
app.get('/api/admin/orders', (req,res) => { db.all(`SELECT * FROM orders ORDER BY date DESC`, (e,rows)=>res.json(rows||[])); });
app.get('/api/admin/customers', (req,res) => { db.all(`SELECT * FROM customers ORDER BY total_spent DESC`, (e,rows)=>res.json(rows||[])); });
app.get('/api/admin/stock-log', (req,res) => { db.all(`SELECT * FROM stock_log ORDER BY id DESC`, (e,rows)=>res.json(rows||[])); });
app.post('/api/admin/orders/:id/status', (req,res) => { db.run(`UPDATE orders SET status=? WHERE id=?`, [req.body.status, req.params.id], ()=>res.json({success:true})); });
app.post('/api/admin/restock', (req,res) => {
  const {product_id, qty} = req.body; const date=today();
  db.get(`SELECT * FROM products WHERE id=?`, [product_id], (e,p) => { if(!p) return res.json({success:false}); const ns=p.stock+parseInt(qty); db.run(`UPDATE products SET stock=? WHERE id=?`, [ns, product_id]); db.run(`INSERT INTO stock_log (date,product_name,type,qty,cost,stock_after,note) VALUES (?,?,?,?,?,?,?)`, [date,p.name,'IN',qty,p.cost,ns,'Restock by Admin']); res.json({success:true, newStock:ns}); });
});

// NEW: ADD PRODUCT
app.post('/api/admin/products', (req,res) => {
  const {name,category,price,cost,stock,img,badge,description} = req.body;
  if(!name||!price) return res.json({success:false, message:'Name and Price required'});
  db.run(`INSERT INTO products (name,category,price,cost,stock,img,badge,description) VALUES (?,?,?,?,?,?,?,?)`, [name,category||'smoked',price,cost||0,stock||0,img||'images/bucket.jpg',badge||'NEW',description||''], function(){ res.json({success:true, id:this.lastID}); });
});
app.post('/api/admin/products/:id/delete', (req,res) => { db.run(`DELETE FROM products WHERE id=?`, [req.params.id], ()=>res.json({success:true})); });

// NEW: CHANGE PASSWORD
app.post('/api/admin/change-password', (req,res) => {
  const {email, oldPassword, newPassword} = req.body;
  if(!newPassword || newPassword.length < 4) return res.json({success:false, message:'New password must be at least 4 characters'});
  db.get(`SELECT * FROM admins WHERE email=? AND password=?`, [email, oldPassword], (e,row) => {
    if(!row) return res.json({success:false, message:'Old password is wrong'});
    db.run(`UPDATE admins SET password=? WHERE email=?`, [newPassword, email], ()=>res.json({success:true}));
  });
});

// NEW: MANAGE ADMINS
app.get('/api/admin/admins', (req,res) => { db.all(`SELECT id,name,email,role,created_at FROM admins ORDER BY id`, (e,rows)=>res.json(rows||[])); });
app.post('/api/admin/admins', (req,res) => {
  const {name,email,password,role} = req.body;
  if(!name||!email||!password) return res.json({success:false, message:'Name, Email and Password required'});
  db.run(`INSERT INTO admins (name,email,password,role,created_at) VALUES (?,?,?,?,?)`, [name,email,password,role||'admin', today()], function(err){ if(err) return res.json({success:false, message:'Email already exists'}); res.json({success:true, id:this.lastID}); });
});
app.post('/api/admin/admins/:id/delete', (req,res) => { db.run(`DELETE FROM admins WHERE id=?`, [req.params.id], ()=>res.json({success:true})); });

app.listen(PORT, ()=> console.log(`Fishflow Project running at http://localhost:${PORT}`));