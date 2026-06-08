require("dotenv").config();

const express = require("express");
const session = require("express-session");
const mysql = require("mysql2");

const app = express();

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: "supersecretkey",
  resave: false,
  saveUninitialized: false
}));

app.set("view engine", "ejs");
app.set("views", "./views");
app.use(express.static("public"));


// ================= DATABASE =================

const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: "student",
  database: "serviceconnect"
});

db.connect(err => {
  if (err) {
    console.error("MySQL Error:", err.message);
    return;
  }

  console.log("MySQL Connected");

  db.query(`
  CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) UNIQUE,
    password VARCHAR(255),
    role ENUM('user','provider','admin') DEFAULT 'user',
    name VARCHAR(255),
    phone VARCHAR(50),
    bio TEXT
  )`);

  db.query(`
  CREATE TABLE IF NOT EXISTS providers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255),
    service VARCHAR(255),
    location VARCHAR(255),
    phone VARCHAR(50),
    description TEXT,
    owner_id INT,
    min_rate DECIMAL(10,2) DEFAULT 0.00,
    status ENUM('pending','approved') DEFAULT 'pending'
  )`);

  db.query(`
  CREATE TABLE IF NOT EXISTS bookings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    provider_id INT,
    user_id INT,
    service VARCHAR(255),
    customer_name VARCHAR(255),
    customer_phone VARCHAR(50),
    customer_address TEXT,
    problem_description TEXT,
    booking_date DATE,
    time_slot VARCHAR(50),
    status ENUM('pending','confirmed','cancelled','completed') DEFAULT 'pending',
    is_reviewed BOOLEAN DEFAULT FALSE
  )`);

  db.query(`
  CREATE TABLE IF NOT EXISTS reviews (
    id INT AUTO_INCREMENT PRIMARY KEY,
    provider_id INT,
    user_id INT,
    rating INT,
    comment TEXT
  )`);
});


// ================= AUTH =================

function requireLogin(req,res,next){
  if(!req.session.user) return res.redirect("/login");
  next();
}

function requireProvider(req,res,next){
  if(!req.session.user || req.session.user.role !== "provider")
    return res.redirect("/login");
  next();
}

function requireAdmin(req,res,next){
  if(!req.session.user || req.session.user.role !== "admin")
    return res.redirect("/login");
  next();
}


// ================= HOME =================

app.get("/", (req,res)=>{
  res.render("index",{user:req.session.user});
});


// ================= REGISTER =================

app.get("/signup",(req,res)=>{
  res.render("signup");
});

app.post("/register",(req,res)=>{
  const {email,password,role} = req.body;

  db.query(
    "INSERT INTO users (email,password,role) VALUES (?,?,?)",
    [email,password,role],
    err=>{
      if(err) return res.send("User exists");
      res.redirect("/login");
    }
  );
});


// ================= LOGIN =================

app.get("/login",(req,res)=>{
  res.render("login",{error:req.query.error});
});

app.post("/login",(req,res)=>{
  const {email,password} = req.body;

  db.query(
    "SELECT * FROM users WHERE email=? AND password=?",
    [email,password],
    (err,result)=>{

      if(result.length===0)
        return res.redirect("/login?error=Invalid");

      req.session.user = result[0];

      if(result[0].role==="admin")
        return res.redirect("/admin");

      if(result[0].role==="provider")
        return res.redirect("/provider-dashboard");

      res.redirect("/services");
    }
  );
});


// ================= LOGOUT =================

app.get("/logout",(req,res)=>{
  req.session.destroy(()=>res.redirect("/login"));
});


// ================= SERVICES =================

app.get("/services",(req,res)=>{
  const { search = "", location = "" } = req.query;

  // 1. Get all unique services for the dropdown
  db.query(
    "SELECT DISTINCT service FROM providers WHERE status='approved'",
    (err, serviceResults) => {
      const servicesList = serviceResults.map(s => s.service);

      // 2. Main query with filtering
      let sql = `
        SELECT p.*, 
               IFNULL(AVG(r.rating),0) avg_rating,
               COUNT(DISTINCT r.id) total_reviews,
               (SELECT COUNT(*) FROM bookings WHERE provider_id = p.id AND status = 'completed') service_history
        FROM providers p
        LEFT JOIN reviews r ON p.id=r.provider_id
        WHERE p.status='approved'
      `;

      const params = [];
      if (search) {
        sql += " AND p.service = ?";
        params.push(search);
      }
      if (location) {
        sql += " AND p.location LIKE ?";
        params.push(`%${location}%`);
      }

      sql += " GROUP BY p.id";

      db.query(sql, params, (err, results) => {
        res.render("services", {
          providers: results,
          servicesList: servicesList,
          search: search,
          location: location,
          user: req.session.user
        });
      });
    }
  );
});


// ================= PROVIDER DASHBOARD =================

app.get("/provider-dashboard", requireProvider, (req,res)=>{
  db.query(
    "SELECT * FROM providers WHERE owner_id=?",
    [req.session.user.id],
    (err,results)=>{
      res.render("provider-dashboard",{
        listings:results,
        user:req.session.user
      });
    }
  );
});


app.get("/provider/:id", requireLogin, (req,res)=>{
  db.query(
    "SELECT * FROM providers WHERE id=?",
    [req.params.id],
    (err,provider)=>{
      if(!provider[0]) return res.redirect("/services");

      db.query(
        "SELECT * FROM reviews WHERE provider_id=?",
        [req.params.id],
        (err,reviews)=>{
           db.query(
             "SELECT COUNT(*) count FROM bookings WHERE provider_id = ? AND status = 'completed'",
             [req.params.id],
             (err, history) => {
                res.render("provider",{
                  provider:provider[0],
                  reviews:reviews,
                  service_history: history[0].count,
                  user:req.session.user
                });
             }
           );
        }
      );
    }
  );
});


// ================= PROVIDER PROFILE (EDIT) =================

app.get("/provider-profile", requireProvider, (req,res)=>{
  db.query(
    "SELECT * FROM users WHERE id=?",
    [req.session.user.id],
    (err,user)=>{
      res.render("provider-profile",{ user:user[0] });
    }
  );
});


// ================= UPDATE PROFILE =================

app.post("/update-profile", requireLogin, (req,res)=>{
  const {name,phone,bio} = req.body;

  db.query(
    "UPDATE users SET name=?, phone=?, bio=? WHERE id=?",
    [name,phone,bio,req.session.user.id],
    ()=>res.redirect("/provider-profile")
  );
});


// ================= SUBMIT PROVIDER =================

app.post("/submit-provider", requireProvider, (req,res)=>{
  const {name,service,location,phone,description,min_rate}=req.body;

  db.query(
    `INSERT INTO providers
    (name,service,location,phone,description,min_rate,owner_id,status)
    VALUES (?,?,?,?,?,?,?,'pending')`,
    [name,service,location,phone,description,min_rate,req.session.user.id],
    ()=>res.redirect("/provider-dashboard")
  );
});


// ================= BOOK PAGE =================

app.get("/book/:providerId", requireLogin, (req,res)=>{
  db.query(
    "SELECT * FROM providers WHERE id=?",
    [req.params.providerId],
    (err,results)=>{
      res.render("book",{provider:results[0], user:req.session.user});
    }
  );
});


// ================= SAVE BOOKING =================

app.post("/book-service", requireLogin, (req,res)=>{

  const {
    provider_id,
    service,
    customer_name,
    customer_phone,
    customer_address,
    problem_description,
    booking_date,
    time_slot
  } = req.body;

  db.query(
    `INSERT INTO bookings
    (provider_id,user_id,service,customer_name,customer_phone,customer_address,problem_description,booking_date,time_slot)
    VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      provider_id,
      req.session.user.id,
      service,
      customer_name,
      customer_phone,
      customer_address,
      problem_description,
      booking_date,
      time_slot
    ],
    ()=>res.redirect("/my-bookings")
  );
});


// ================= USER BOOKINGS =================

app.get("/my-bookings", requireLogin, (req,res)=>{
  db.query(
    `SELECT b.*,p.name
     FROM bookings b
     JOIN providers p ON b.provider_id=p.id
     WHERE b.user_id=?`,
    [req.session.user.id],
    (err,results)=>{
      res.render("my-bookings",{bookings:results,user:req.session.user});
    }
  );
});


// ================= PROVIDER BOOKINGS =================

app.get("/provider-bookings", requireProvider, (req, res) => {

  db.query(
    `SELECT 
      b.id,
      b.service,
      b.customer_name,
      b.customer_phone,
      b.customer_address,
      b.problem_description,
      b.booking_date,
      b.time_slot,
      b.status,
      u.email
     FROM bookings b
     JOIN users u ON b.user_id = u.id
     JOIN providers p ON b.provider_id = p.id
     WHERE p.owner_id=?`,
    [req.session.user.id],
    (err, results) => {

      if(err){
        console.error(err);
        return res.send("Database error");
      }

      res.render("provider-bookings", {
        bookings: results,
        user: req.session.user
      });

    }
  );

});


// ================= CONFIRM / REJECT =================

app.post("/confirm-booking/:id", requireProvider, (req,res)=>{
  db.query("UPDATE bookings SET status='confirmed' WHERE id=?",
  [req.params.id],
  ()=>res.redirect("/provider-bookings"));
});

app.post("/complete-booking/:id", requireProvider, (req,res)=>{
  db.query("UPDATE bookings SET status='completed' WHERE id=?",
  [req.params.id],
  ()=>res.redirect("/provider-bookings"));
});

app.post("/reject-booking/:id", requireProvider, (req,res)=>{
  db.query("UPDATE bookings SET status='cancelled' WHERE id=?",
  [req.params.id],
  ()=>res.redirect("/provider-bookings"));
});


// ================= SUBMIT REVIEW =================

app.post("/submit-review", requireLogin, (req,res)=>{
  const {provider_id, rating, comment, booking_id} = req.body;

  db.query(
    "INSERT INTO reviews (provider_id,user_id,rating,comment) VALUES (?,?,?,?)",
    [provider_id, req.session.user.id, rating, comment],
    () => {
      // If review is linked to a booking, mark it as reviewed
      if (booking_id) {
        db.query("UPDATE bookings SET is_reviewed = TRUE WHERE id = ?", [booking_id]);
      }
      res.redirect(booking_id ? "/my-bookings" : "/provider/"+provider_id);
    }
  );
});


// ================= ADMIN =================

app.get("/admin", requireAdmin, (req,res)=>{
  const queries = {
    pending: "SELECT * FROM providers WHERE status='pending'",
    allProviders: "SELECT * FROM providers",
    allUsers: "SELECT * FROM users WHERE role != 'admin'"
  };

  db.query(queries.pending, (err, pending) => {
    db.query(queries.allProviders, (err, allProviders) => {
      db.query(queries.allUsers, (err, allUsers) => {
        res.render("admin", {
          pending: pending,
          allProviders: allProviders,
          allUsers: allUsers,
          user: req.session.user
        });
      });
    });
  });
});

app.post("/admin/delete-provider/:id", requireAdmin, (req,res)=>{
  db.query("DELETE FROM providers WHERE id=?", [req.params.id], () => {
    res.redirect("/admin");
  });
});

app.post("/admin/delete-user/:id", requireAdmin, (req,res)=>{
  db.query("DELETE FROM users WHERE id=?", [req.params.id], () => {
    res.redirect("/admin");
  });
});

app.post("/approve/:id", requireAdmin, (req,res)=>{
  db.query(
    "UPDATE providers SET status='approved' WHERE id=?",
    [req.params.id],
    ()=>res.redirect("/admin")
  );
});

app.post("/reject/:id", requireAdmin, (req,res)=>{
  db.query(
    "DELETE FROM providers WHERE id=?",
    [req.params.id],
    ()=>res.redirect("/admin")
  );
});


// ================= START =================

app.listen(3000,()=>{
  console.log("Server running http://localhost:3000");
});