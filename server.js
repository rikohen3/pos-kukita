import express from 'express';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';

process.env.TZ = "Asia/Makassar";

const app = express();
const prisma = new PrismaClient();
const PORT = 5000;

app.use(cors());
app.use(express.json());

// Helper: Rentang waktu hari ini (WITA)
function getTodayRange() {
  const s = new Date(); s.setHours(0, 0, 0, 0);
  const e = new Date(); e.setHours(23, 59, 59, 999);
  return { gte: s, lte: e };
}

// Helper: Bersihkan prefix [Tunai]/[Transfer] untuk deteksi duplikat keterangan
function normalizeExpDesc(desc) {
  return (desc || '').replace(/^\[(Tunai|Transfer)\]\s*/i, '').trim().toLowerCase();
}

// Helper: Cek PIN Pemilik/Admin sekaligus kenali nama pemiliknya
async function getAdminByPin(pin) {
  if (pin === '1919') return { name: 'Zie', role: 'admin' };
  if (pin === '0606') return { name: 'Sari', role: 'admin' };
  const pinSetting = await prisma.setting.findUnique({ where: { name: 'admin_pin' } });
  const validPin = pinSetting ? pinSetting.value : '030388';
  if (pin === validPin) return { name: 'Admin Toko', role: 'admin' };
  return null;
}

// ==========================================
// LOGIN & OTORISASI 3 LEVEL (ADMIN, SUPERVISOR, KASIR)
// ==========================================
app.post('/api/login', async (req, res) => {
  const { pin } = req.body;
  if (!pin) return res.json({ success: false });
  const pinStr = String(pin).trim();
  try {
    const admin = await getAdminByPin(pinStr);
    if (admin) {
      return res.json({ success: true, data: admin });
    }
    const cashier = await prisma.cashier.findUnique({ where: { pin: pinStr } });
    if (cashier) {
      return res.json({ success: true, data: { name: cashier.name, role: cashier.role || 'kasir' } });
    }
    res.json({ success: false });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

app.post('/api/settings/verify-pin', async (req, res) => {
  const { pin, allowSupervisor } = req.body;
  if (!pin) return res.json({ success: false });
  const pinStr = String(pin).trim();
  try {
    const admin = await getAdminByPin(pinStr);
    if (admin) {
      return res.json({ success: true, role: admin.role, name: admin.name });
    }
    if (allowSupervisor) {
      const cashier = await prisma.cashier.findUnique({ where: { pin: pinStr } });
      if (cashier && cashier.role === 'supervisor') {
        return res.json({ success: true, role: 'supervisor', name: cashier.name });
      }
    }
    res.json({ success: false });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

app.put('/api/settings/update-pin', async (req, res) => {
  const { oldPin, newPin } = req.body;
  try {
    const pinSetting = await prisma.setting.findUnique({ where: { name: 'admin_pin' } });
    if (oldPin !== (pinSetting ? pinSetting.value : '030388')) {
      return res.json({ success: false });
    }
    await prisma.setting.upsert({
      where: { name: 'admin_pin' },
      update: { value: newPin },
      create: { id: 1, name: 'admin_pin', value: newPin }
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

// ==========================================
// SALDO AWAL LACI ONLINE (DATABASE NEON)
// ==========================================
app.get('/api/cash-drawer', async (req, res) => {
  const { date } = req.query;
  if (!date) return res.status(400).json({ success: false });
  try {
    const record = await prisma.cashDrawer.findUnique({ where: { date } });
    res.json({
      success: true,
      data: {
        date,
        amount: record ? record.amount : 0,
        updatedBy: record ? record.updatedBy : null
      }
    });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

app.put('/api/cash-drawer', async (req, res) => {
  const { date, amount, cashierName } = req.body;
  const parsedAmount = parseInt(amount);
  if (!date || isNaN(parsedAmount) || parsedAmount < 0) {
    return res.status(400).json({ success: false, message: 'Data saldo tidak valid' });
  }
  const actor = cashierName || 'Admin Toko';
  try {
    const record = await prisma.cashDrawer.upsert({
      where: { date },
      update: { amount: parsedAmount, updatedBy: actor },
      create: { date, amount: parsedAmount, updatedBy: actor }
    });
    await prisma.auditLog.create({
      data: {
        action: 'SET_SALDO_LACI',
        description: `Mengatur Saldo Awal Laci tanggal ${date} menjadi Rp ${parsedAmount}`,
        cashierName: actor
      }
    });
    res.json({ success: true, data: record });
  } catch (error) {
    res.status(500).json({ success: false });
  }
});

// ==========================================
// KATALOG & PRODUK
// ==========================================
app.get('/api/catalog', async (req, res) => {
  try {
    const products = await prisma.product.findMany({ include: { category: true, supplier: true } });
    const packages = await prisma.package.findMany({ include: { items: { include: { product: true } } } });
    res.json({ success: true, data: { products, packages } });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.put('/api/products/:id/reset-age', async (req, res) => {
  try {
    await prisma.product.update({
      where: { id: parseInt(req.params.id) },
      data: { lastRestock: new Date() }
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.post('/api/products', async (req, res) => {
  const { name, categoryId, supplierId, buyPrice, sellPrice, stock, image, cashierName } = req.body;
  const actor = cashierName || 'Admin Toko';
  const initStock = parseInt(stock) || 0;
  try {
    const newProduct = await prisma.product.create({
      data: {
        name,
        categoryId: parseInt(categoryId),
        supplierId: parseInt(supplierId),
        buyPrice: parseInt(buyPrice) || 0,
        sellPrice: parseInt(sellPrice),
        stock: initStock,
        lastRestock: initStock > 0 ? new Date() : null,
        image: image || null
      }
    });
    if (initStock > 0) {
      await prisma.stockHistory.create({
        data: {
          productId: newProduct.id,
          productName: newProduct.name,
          qtyAdded: initStock,
          newTotal: initStock,
          cashierName: actor
        }
      });
    }
    await prisma.auditLog.create({
      data: {
        action: 'TAMBAH_PRODUK',
        description: `Menambah produk baru "${newProduct.name}" (Modal Rp ${newProduct.buyPrice}, Jual Rp ${newProduct.sellPrice}, Stok awal ${initStock} Pcs)`,
        cashierName: actor
      }
    });
    res.json({ success: true, data: newProduct });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.put('/api/products/:id', async (req, res) => {
  const { id } = req.params;
  const { name, categoryId, supplierId, buyPrice, sellPrice, image, cashierName } = req.body;
  const actor = cashierName || 'Admin Toko';
  try {
    const oldProduct = await prisma.product.findUnique({ where: { id: parseInt(id) } });
    const updatedProduct = await prisma.product.update({
      where: { id: parseInt(id) },
      data: {
        name,
        categoryId: parseInt(categoryId),
        supplierId: parseInt(supplierId),
        buyPrice: parseInt(buyPrice) || 0,
        sellPrice: parseInt(sellPrice),
        image: image || null
      }
    });
    await prisma.auditLog.create({
      data: {
        action: 'EDIT_PRODUK',
        description: `Mengubah produk "${oldProduct ? oldProduct.name : updatedProduct.name}" -> "${updatedProduct.name}" (Modal Rp ${updatedProduct.buyPrice}, Jual Rp ${updatedProduct.sellPrice})`,
        cashierName: actor
      }
    });
    res.json({ success: true, data: updatedProduct });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.put('/api/products/:id/stock-v2', async (req, res) => {
  const { id } = req.params;
  const { newStock, incrementBy, cashierName: bodyCashier, reason: bodyReason } = req.body;
  const cashier = req.query.cashier || bodyCashier || 'Admin Toko';
  const reason = req.query.reason || bodyReason || '';

  try {
    const result = await prisma.$transaction(async (tx) => {
      const oldProduct = await tx.product.findUnique({ where: { id: parseInt(id) } });
      if (!oldProduct) throw new Error('Produk tidak ditemukan');

      let targetStock;
      if (incrementBy !== undefined && incrementBy !== null) {
        const delta = parseInt(incrementBy);
        if (isNaN(delta)) throw new Error('Jumlah perubahan stok tidak valid');
        targetStock = Math.max(0, oldProduct.stock + delta);
      } else {
        targetStock = parseInt(newStock);
        if (isNaN(targetStock) || targetStock < 0) throw new Error('Stok baru tidak valid');
      }

      const selisih = targetStock - oldProduct.stock;
      let updateData = { stock: targetStock };
      if (selisih > 0) updateData.lastRestock = new Date();

      const updatedProduct = await tx.product.update({
        where: { id: parseInt(id) },
        data: updateData
      });
      const textAlasan = reason ? ` | Alasan: ${reason}` : '';

      if (selisih > 0) {
        await tx.stockHistory.create({
          data: {
            productId: updatedProduct.id,
            productName: updatedProduct.name,
            qtyAdded: selisih,
            newTotal: targetStock,
            cashierName: cashier
          }
        });
        if (reason) {
          await tx.auditLog.create({
            data: {
              action: 'KOREKSI_STOK_PLUS',
              description: `Menambah manual stok ${updatedProduct.name} (+${selisih} Pcs)${textAlasan}`,
              cashierName: cashier
            }
          });
        }
      } else if (selisih < 0) {
        await tx.auditLog.create({
          data: {
            action: 'KOREKSI_STOK_MINUS',
            description: `Mengurangi stok ${updatedProduct.name} (${selisih} Pcs)${textAlasan}`,
            cashierName: cashier
          }
        });
      }
      return updatedProduct;
    });
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// TRANSAKSI KASIR & PIUTANG
// ==========================================
app.post('/api/checkout', async (req, res) => {
  const { cart, paymentMethod, cashReceived, totalAmount, isPackage, customerName } = req.body;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lastSale = await tx.sale.findFirst({ orderBy: { id: 'desc' } });
      const nextId = lastSale ? lastSale.id + 1 : 1;
      const sequence = String(nextId).padStart(5, '0');
      const prefix = isPackage ? 'PKT-' : 'INV-';
      const invoiceNumber = customerName ? `${prefix}${sequence} (${customerName})` : `${prefix}${sequence}`;

      const sale = await tx.sale.create({
        data: { invoice: invoiceNumber, totalAmount, paymentMethod, cashReceived: cashReceived || 0 }
      });

      for (const item of cart) {
        if (item.type === 'product') {
          await tx.product.update({ where: { id: item.id }, data: { stock: { decrement: item.qty } } });
          await tx.saleItem.create({ data: { saleId: sale.id, productId: item.id, qty: item.qty, price: item.price, subtotal: item.price * item.qty } });
        } else if (item.type === 'package') {
          const packageInfo = await tx.package.findUnique({ where: { id: item.id }, include: { items: true } });
          for (const pkgItem of packageInfo.items) {
            await tx.product.update({ where: { id: pkgItem.productId }, data: { stock: { decrement: pkgItem.qty * item.qty } } });
          }
          await tx.saleItem.create({ data: { saleId: sale.id, packageId: item.id, qty: item.qty, price: item.price, subtotal: item.price * item.qty } });
        }
      }
      return sale;
    });
    res.json({ success: true, data: result });
  } catch (error) { res.status(400).json({ success: false }); }
});

app.put('/api/transactions/:invoice/pay', async (req, res) => {
  const { invoice } = req.params;
  const { paymentMethod, paymentDate, notes, cashierName } = req.body;
  const actor = cashierName || 'Admin Toko';

  try {
    const sales = await prisma.sale.findMany({ where: { invoice } });
    if (sales.length === 0) return res.json({ success: false });
    const sale = sales[0];

    let newInvoice = sale.invoice.replace('TAGIHAN-', 'LUNAS-').replace('INV-', 'LUNAS-INV-');
    if (notes) newInvoice += ` [Ket: ${notes}]`;

    let updateData = {
      paymentMethod: paymentMethod,
      cashReceived: paymentMethod === 'Tunai' ? sale.totalAmount : 0,
      invoice: newInvoice
    };

    if (paymentDate) {
      const d = new Date(paymentDate);
      const now = new Date();
      d.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
      updateData.createdAt = d;
    } else {
      updateData.createdAt = new Date();
    }

    await prisma.$transaction(async (tx) => {
      await tx.sale.update({ where: { id: sale.id }, data: updateData });
      await tx.auditLog.create({
        data: {
          action: 'LUNAS_PIUTANG',
          description: `Melunasi piutang ${sale.invoice.split(' [')[0]} senilai Rp ${sale.totalAmount} via ${paymentMethod}${notes ? ` (${notes})` : ''}`,
          cashierName: actor
        }
      });
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.delete('/api/transactions/:invoice', async (req, res) => {
  const { invoice } = req.params;
  const cashier = req.query.cashier || 'Admin Toko';
  try {
    const sale = await prisma.sale.findUnique({ where: { invoice: invoice }, include: { items: true } });
    if (!sale) return res.json({ success: false });
    await prisma.$transaction(async (tx) => {
      for (const item of sale.items) {
        if (item.productId) {
          await tx.product.update({ where: { id: item.productId }, data: { stock: { increment: item.qty } } });
        }
      }
      await tx.saleItem.deleteMany({ where: { saleId: sale.id } });
      await tx.sale.delete({ where: { id: sale.id } });

      await tx.auditLog.create({
        data: {
          action: 'HAPUS_STRUK',
          description: `Membatalkan struk ${invoice} senilai Rp ${sale.totalAmount}`,
          cashierName: cashier
        }
      });
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.get('/api/piutang', async (req, res) => {
  try {
    const sales = await prisma.sale.findMany({
      where: { paymentMethod: 'Piutang' },
      orderBy: { createdAt: 'desc' },
      include: { items: { include: { product: true, package: true } } }
    });
    const formatted = sales.map(s => ({
      id: s.id,
      invoice: s.invoice,
      time: s.createdAt,
      total: s.totalAmount,
      items: s.items.map(i => `${i.product ? i.product.name : i.package?.name} (x${i.qty})`).join(', '),
      detailedItems: s.items.map(i => ({
        name: i.product ? i.product.name : i.package?.name,
        qty: i.qty,
        price: i.price,
        subtotal: i.subtotal || (i.price * i.qty)
      }))
    }));
    res.json({ success: true, data: formatted });
  } catch (error) { res.status(500).json({ success: false }); }
});

// ==========================================
// BUKU PESANAN (PO)
// ==========================================
app.get('/api/orders', async (req, res) => {
  try {
    res.json({
      success: true,
      data: await prisma.order.findMany({
        where: { status: 'Menunggu' },
        include: { items: { include: { product: true, package: true } } },
        orderBy: { pickupDate: 'asc' }
      })
    });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.post('/api/orders', async (req, res) => {
  const { customerName, customerPhone, pickupDate, cart, shippingCost, downPayment, paymentMethod, notes, cashierName, totalAmount } = req.body;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const lastOrder = await tx.order.findFirst({ orderBy: { id: 'desc' } });
      const nextId = lastOrder ? lastOrder.id + 1 : 1;
      const sequence = String(nextId).padStart(5, '0');
      const invoice = `PO-${sequence}`;
      const finalTotal = totalAmount || cart.reduce((sum, item) => sum + (item.price * item.qty), 0);

      const ongkir = parseInt(shippingCost) || 0;
      const dp = parseInt(downPayment) || 0;
      const order = await tx.order.create({
        data: {
          invoice,
          customerName,
          customerPhone,
          pickupDate: new Date(pickupDate),
          totalAmount: finalTotal,
          shippingCost: ongkir,
          downPayment: dp,
          paymentMethod,
          notes,
          cashierName: cashierName || 'Admin Toko',
          status: 'Menunggu',
          paymentStatus: (dp >= finalTotal + ongkir) ? 'Lunas' : 'Belum Lunas'
        }
      });

      for (const item of cart) {
        if (item.type === 'product') {
          await tx.orderItem.create({ data: { orderId: order.id, productId: item.id, qty: item.qty, price: item.price, subtotal: item.price * item.qty } });
        } else {
          await tx.orderItem.create({ data: { orderId: order.id, packageId: item.id, qty: item.qty, price: item.price, subtotal: item.price * item.qty } });
        }
      }
      if (dp > 0) {
        await tx.sale.create({
          data: {
            invoice: `DP-${invoice} (${customerName})`,
            totalAmount: dp,
            paymentMethod: paymentMethod || 'Tunai',
            cashReceived: (paymentMethod || 'Tunai') === 'Tunai' ? dp : 0
          }
        });
      }
      return order;
    });
    res.json({ success: true, data: result });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.put('/api/orders/:id/complete', async (req, res) => {
  const { id } = req.params;
  const { paymentMethod } = req.body;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: parseInt(id) }, include: { items: true } });
      await tx.order.update({ where: { id: parseInt(id) }, data: { status: 'Selesai', paymentStatus: 'Lunas' } });

      for (const item of order.items) {
        if (item.productId) {
          await tx.product.update({ where: { id: item.productId }, data: { stock: { decrement: item.qty } } });
        } else if (item.packageId) {
          const pkg = await tx.package.findUnique({ where: { id: item.packageId }, include: { items: true } });
          for (const pkgItem of pkg.items) {
            await tx.product.update({ where: { id: pkgItem.productId }, data: { stock: { decrement: pkgItem.qty * item.qty } } });
          }
        }
      }
      const remainingBalance = (order.totalAmount + order.shippingCost) - order.downPayment;
      const finalPaymentMethod = paymentMethod || order.paymentMethod || 'Tunai';

      const prefix = finalPaymentMethod === 'Piutang' ? 'TAGIHAN' : 'LUNAS';
      const sale = await tx.sale.create({
        data: {
          invoice: `${prefix}-${order.invoice} (${order.customerName})`,
          totalAmount: remainingBalance,
          paymentMethod: finalPaymentMethod,
          cashReceived: finalPaymentMethod === 'Tunai' ? remainingBalance : 0
        }
      });

      for (const item of order.items) {
        await tx.saleItem.create({ data: { saleId: sale.id, productId: item.productId, packageId: item.packageId, qty: item.qty, price: item.price, subtotal: item.subtotal } });
      }
      return order;
    });
    res.json({ success: true, data: result });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.delete('/api/orders/:id', async (req, res) => {
  const { id } = req.params;
  const cashier = req.query.cashier || 'Admin Toko';
  try {
    const order = await prisma.order.findUnique({ where: { id: parseInt(id) } });
    if (!order) return res.json({ success: false });
    await prisma.$transaction(async (tx) => {
      if (order.downPayment > 0) {
        await tx.sale.deleteMany({ where: { invoice: { startsWith: `DP-${order.invoice}` } } });
      }
      await tx.orderItem.deleteMany({ where: { orderId: parseInt(id) } });
      await tx.order.delete({ where: { id: parseInt(id) } });
      await tx.auditLog.create({
        data: {
          action: 'BATAL_PO',
          description: `Membatalkan pesanan ${order.invoice} (${order.customerName}) senilai Rp ${order.totalAmount}`,
          cashierName: cashier
        }
      });
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

// ==========================================
// TERIMA BARANG VENDOR & PENGELUARAN (ANTI-DOBEL)
// ==========================================
app.post('/api/restock', async (req, res) => {
  const { supplierId, supplierName, items, discount, tambahan, paymentMethod, notes, printNow, cashierName, forceDuplicate } = req.body;
  const actor = cashierName || 'Admin Toko';
  try {
    // Hitung grandTotal terlebih dahulu untuk deteksi potensi dobel
    let previewTotal = 0;
    for (const item of items) {
      previewTotal += ((item.buyPrice || 0) * parseInt(item.qty));
    }
    const previewGrandTotal = previewTotal - (parseInt(discount) || 0) + (parseInt(tambahan) || 0);

    // Deteksi transaksi kembar hari ini (nota vendor atau bayar vendor manual)
    if (printNow && paymentMethod !== 'Titip Jual' && !forceDuplicate && previewGrandTotal > 0) {
      const sameAmountToday = await prisma.expense.findMany({
        where: { createdAt: getTodayRange(), amount: previewGrandTotal },
        orderBy: { createdAt: 'desc' }
      });
      const supLower = (supplierName || '').toLowerCase();
      const dup = sameAmountToday.find(e => {
        if (e.category === 'Pembayaran Vendor (Kue / Stok)') return true;
        if (e.category === 'Pembelian Stok / Restock') {
          try {
            const p = JSON.parse(e.description);
            return (p.sup || p.supplier || '').toLowerCase() === supLower;
          } catch (_) { return false; }
        }
        return supLower && (e.description || '').toLowerCase().includes(supLower);
      });
      if (dup) {
        return res.json({
          success: false,
          isDuplicate: true,
          existing: { category: dup.category, description: dup.description, amount: dup.amount, createdAt: dup.createdAt }
        });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      let totalCost = 0;
      const rincianNota = [];
      for (const item of items) {
        if (!item.alreadyInStock) {
          const product = await tx.product.update({
            where: { id: parseInt(item.id) },
            data: { stock: { increment: parseInt(item.qty) }, lastRestock: new Date() }
          });

          await tx.stockHistory.create({
            data: {
              productId: product.id,
              productName: product.name,
              qtyAdded: parseInt(item.qty),
              newTotal: product.stock,
              cashierName: actor
            }
          });
        }
        totalCost += ((item.buyPrice || 0) * parseInt(item.qty));
        rincianNota.push(`${item.name} (x${item.qty})`);
      }

      const grandTotal = totalCost - (parseInt(discount) || 0) + (parseInt(tambahan) || 0);
      const lastExp = await tx.expense.findFirst({ orderBy: { id: 'desc' } });
      const nextId = lastExp ? lastExp.id + 1 : 1;
      const sequence = String(nextId).padStart(5, '0');
      let expense = null;
      const notaID = `NOTA-${sequence}`;

      if (printNow && paymentMethod !== 'Titip Jual') {
        const notaData = {
          sup: supplierName,
          inv: notaID,
          c: items.map(i => [parseInt(i.id), parseInt(i.qty), parseInt(i.buyPrice || 0)]),
          tot: totalCost,
          disc: parseInt(discount) || 0,
          tamb: parseInt(tambahan) || 0,
          gTot: grandTotal,
          met: paymentMethod,
          ket: notes || '',
          rin: rincianNota.join(', ').substring(0, 100)
        };
        expense = await tx.expense.create({
          data: { category: 'Pembelian Stok / Restock', description: JSON.stringify(notaData), amount: grandTotal }
        });
      }
      return { totalCost, discount, tambahan, grandTotal, expense, method: paymentMethod, invoice: notaID };
    });
    res.json({ success: true, data: result });
  } catch (error) { res.status(500).json({ success: false, message: error.message }); }
});

app.post('/api/expenses', async (req, res) => {
  const { category, description, amount, paymentMethod, cashierName, forceDuplicate } = req.body;
  const parsedAmount = parseInt(amount);
  if (isNaN(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ success: false, message: 'Nominal tidak valid' });
  }
  const actor = cashierName || 'Admin Toko';
  const finalDesc = paymentMethod === 'Transfer' ? `[Transfer] ${description}` : `[Tunai] ${description}`;

  try {
    // Deteksi otomatis transaksi kembar hari ini
    if (!forceDuplicate) {
      const sameAmountToday = await prisma.expense.findMany({
        where: { createdAt: getTodayRange(), amount: parsedAmount },
        orderBy: { createdAt: 'desc' }
      });
      const newClean = normalizeExpDesc(description);
      const dup = sameAmountToday.find(e => {
        // 1. Nominal sama dengan nota Terima Barang hari ini -> rawan dobel!
        if (e.category === 'Pembelian Stok / Restock') return true;
        // 2. Sama-sama Pembayaran Vendor dengan nominal identik hari ini
        if (category === 'Pembayaran Vendor (Kue / Stok)' && e.category === 'Pembayaran Vendor (Kue / Stok)') return true;
        // 3. Keterangan dan nominal identik hari ini (contoh: klik ganda ongkir yg sama)
        if (newClean && normalizeExpDesc(e.description) === newClean) return true;
        return false;
      });

      if (dup) {
        return res.json({
          success: false,
          isDuplicate: true,
          existing: { category: dup.category, description: dup.description, amount: dup.amount, createdAt: dup.createdAt }
        });
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      const exp = await tx.expense.create({
        data: { category, description: finalDesc, amount: parsedAmount }
      });

      // Catat otomatis ke Riwayat Aktivitas (CCTV) setiap kali ada input manual Pembayaran Vendor
      if (category === 'Pembayaran Vendor (Kue / Stok)') {
        const dupTag = forceDuplicate ? ' [Lanjut Meski Terdeteksi Mirip]' : '';
        await tx.auditLog.create({
          data: {
            action: 'BAYAR_VENDOR_MANUAL',
            description: `Input manual Pembayaran Vendor: ${finalDesc} senilai Rp ${parsedAmount}${dupTag}`,
            cashierName: actor
          }
        });
      }

      return exp;
    });

    res.json({ success: true, data: created });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.delete('/api/expenses/:id', async (req, res) => {
  const cashier = req.query.cashier || 'Admin Toko';
  try {
    const exp = await prisma.expense.findUnique({ where: { id: parseInt(req.params.id) } });
    if (!exp) return res.json({ success: false });
    const jenis = exp.category === 'Pembelian Stok / Restock' ? 'HAPUS_NOTA_VENDOR' : 'HAPUS_PENGELUARAN';
    const detail = exp.category === 'Pembelian Stok / Restock'
      ? `Nota Vendor senilai Rp ${exp.amount}`
      : `Pengeluaran (${exp.category}) senilai Rp ${exp.amount}`;

    await prisma.$transaction(async (tx) => {
      await tx.expense.delete({ where: { id: parseInt(req.params.id) } });
      await tx.auditLog.create({
        data: { action: jenis, description: `Menghapus ${detail}`, cashierName: cashier }
      });
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

// ==========================================
// SUPPLIER & KATEGORI
// ==========================================
app.get('/api/options', async (req, res) => {
  try {
    res.json({ success: true, data: { categories: await prisma.category.findMany(), suppliers: await prisma.supplier.findMany() } });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.post('/api/suppliers', async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ success: false, message: "Nama vendor kosong" });
  try {
    const lastSupplier = await prisma.supplier.findFirst({ orderBy: { id: 'desc' } });
    const nextId = lastSupplier ? lastSupplier.id + 1 : 1;
    const newSupplier = await prisma.supplier.create({ data: { id: nextId, name: name } });
    res.json({ success: true, data: newSupplier });
  } catch (error) {
    console.error("ERROR DATABASE VENDOR:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/api/categories', async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ success: false, message: "Nama kategori kosong" });
  try {
    const lastCategory = await prisma.category.findFirst({ orderBy: { id: 'desc' } });
    const nextId = lastCategory ? lastCategory.id + 1 : 1;
    const newCategory = await prisma.category.create({ data: { id: nextId, name: name } });
    res.json({ success: true, data: newCategory });
  } catch (error) {
    console.error("ERROR DATABASE KATEGORI:", error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==========================================
// LAPORAN & LABA BERSIH BISNIS (OPSI B)
// ==========================================
app.get('/api/reports', async (req, res) => {
  const { period, start, end } = req.query;
  let dateFilter = {};
  if (period === 'today') {
    dateFilter = { createdAt: getTodayRange() };
  } else if (period === 'month') {
    const s = new Date(); s.setDate(1); s.setHours(0, 0, 0, 0);
    const e = new Date(); e.setMonth(e.getMonth() + 1); e.setDate(0); e.setHours(23, 59, 59, 999);
    dateFilter = { createdAt: { gte: s, lte: e } };
  } else if (period === 'custom' && start && end) {
    const s = new Date(start); s.setHours(0, 0, 0, 0);
    const e = new Date(end); e.setHours(23, 59, 59, 999);
    dateFilter = { createdAt: { gte: s, lte: e } };
  }

  try {
    const sales = await prisma.sale.findMany({
      where: dateFilter,
      orderBy: { createdAt: 'desc' },
      include: { items: { include: { product: true, package: { include: { items: { include: { product: true } } } } } } }
    });
    const expenses = await prisma.expense.findMany({ where: dateFilter, orderBy: { createdAt: 'desc' } });
    const stockHistory = await prisma.stockHistory.findMany({ where: dateFilter, orderBy: { createdAt: 'desc' } });

    let totalRevenue = 0, totalCash = 0, totalQris = 0, totalPiutang = 0, totalCOGS = 0;
    sales.forEach(s => {
      if (s.paymentMethod === 'Piutang') {
        totalPiutang += s.totalAmount;
      } else {
        totalRevenue += s.totalAmount;
        if (s.paymentMethod === 'Tunai') { totalCash += s.totalAmount; }
        else if (s.paymentMethod === 'QRIS') { totalQris += s.totalAmount; }
        else if (s.paymentMethod === 'Mix') { totalCash += s.cashReceived; totalQris += (s.totalAmount - s.cashReceived); }
      }
      s.items.forEach(i => {
        if (i.product) {
          totalCOGS += (i.product.buyPrice || 0) * i.qty;
        } else if (i.package && i.package.items) {
          let pkgCOGS = 0;
          i.package.items.forEach(pkgItem => { pkgCOGS += (pkgItem.product.buyPrice || 0) * pkgItem.qty; });
          totalCOGS += pkgCOGS * i.qty;
        }
      });
    });

    let totalExpenses = 0;
    let expTransfer = 0;
    let expCash = 0;
    let totalOpex = 0; // Beban Operasional Murni (di luar Pembelian Stok & Pembayaran Vendor)
    const regularExpenses = [];
    const vendorInvoices = [];

    expenses.forEach(e => {
      totalExpenses += e.amount;
      if (e.category === 'Pembelian Stok / Restock') {
        try {
          const p = JSON.parse(e.description);
          const detailNota = {
            supplier: p.sup || p.supplier,
            invoice: p.inv || p.invoice,
            total: p.tot || p.total,
            discount: p.disc !== undefined ? p.disc : p.discount,
            tambahan: p.tamb !== undefined ? p.tamb : 0,
            grandTotal: p.gTot || p.grandTotal,
            method: p.met || p.method,
            keteranganManual: p.ket || p.keteranganManual,
            rincianTeks: p.rin || p.rincianTeks,
            cart: (p.c || p.cart || []).map(item => {
              if (Array.isArray(item)) return { id: item[0], qty: item[1], buyPrice: item[2] };
              return item;
            })
          };
          vendorInvoices.push({ id: e.id, time: e.createdAt, amount: e.amount, rawDesc: e.description, detailNota: detailNota });

          if (detailNota.method === 'Transfer' || detailNota.method === 'QRIS') { expTransfer += e.amount; } else { expCash += e.amount; }
        } catch (err) {
          regularExpenses.push(e);
          if ((e.description || '').includes('[Transfer]')) { expTransfer += e.amount; } else { expCash += e.amount; }
        }
      } else {
        regularExpenses.push(e);
        if (e.category !== 'Pembayaran Vendor (Kue / Stok)') {
          totalOpex += e.amount;
        }
        if ((e.description || '').includes('[Transfer]')) { expTransfer += e.amount; } else { expCash += e.amount; }
      }
    });

    const grossProfit = (totalRevenue + totalPiutang) - totalCOGS;
    const netBusinessProfit = grossProfit - totalOpex;
    const salesHistory = sales.map(s => ({
      invoice: s.invoice,
      time: s.createdAt,
      paymentMethod: s.paymentMethod,
      total: s.totalAmount,
      items: s.items.map(i => `${i.product ? i.product.name : i.package?.name} (x${i.qty})`).join(', ')
    }));

    res.json({
      success: true,
      data: {
        revenue: totalRevenue,
        revenueCash: totalCash,
        revenueQris: totalQris,
        piutang: totalPiutang,
        grossProfit: grossProfit,
        opex: totalOpex,
        netBusinessProfit: netBusinessProfit,
        expenses: totalExpenses,
        expCash: expCash,
        expTransfer: expTransfer,
        netProfit: totalCash - expCash,
        transactions: sales.length,
        salesHistory,
        expenseHistory: regularExpenses,
        vendorHistory: vendorInvoices,
        stockHistory
      }
    });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.get('/api/reports/items', async (req, res) => {
  const { period, start, end } = req.query;
  let dateFilter = {};
  if (period === 'today') {
    dateFilter = { createdAt: getTodayRange() };
  } else if (period === 'month') {
    const s = new Date(); s.setDate(1); s.setHours(0, 0, 0, 0);
    const e = new Date(); e.setMonth(e.getMonth() + 1); e.setDate(0); e.setHours(23, 59, 59, 999);
    dateFilter = { createdAt: { gte: s, lte: e } };
  } else if (period === 'custom' && start && end) {
    const s = new Date(start); s.setHours(0, 0, 0, 0);
    const e = new Date(end); e.setHours(23, 59, 59, 999);
    dateFilter = { createdAt: { gte: s, lte: e } };
  }

  try {
    const saleItems = await prisma.saleItem.findMany({
      where: { sale: dateFilter },
      include: { product: { include: { supplier: true } }, package: { include: { items: { include: { product: { include: { supplier: true } } } } } } }
    });
    const itemSummary = {};
    const catatBarang = (produk, qtyTerjual, omset, label) => {
      if (!produk) return;
      const key = produk.id + '_' + label;
      if (!itemSummary[key]) {
        itemSummary[key] = {
          id: key,
          name: produk.name + (label === 'Bijian' ? '' : ` (${label})`),
          supplier: produk.supplier ? produk.supplier.name : 'Unknown',
          qtySold: 0,
          totalSales: 0,
          totalProfit: 0
        };
      }
      itemSummary[key].qtySold += qtyTerjual;
      itemSummary[key].totalSales += omset;
      itemSummary[key].totalProfit += (omset - (produk.buyPrice * qtyTerjual));
    };
    saleItems.forEach(item => {
      if (item.product) {
        catatBarang(item.product, item.qty, item.subtotal, (item.price !== item.product.sellPrice) ? 'Paket Snack Box' : 'Bijian');
      } else if (item.package) {
        item.package.items.forEach(isi => {
          catatBarang(isi.product, isi.qty * item.qty, isi.product.sellPrice * (isi.qty * item.qty), 'Paket Permanen');
        });
      }
    });
    res.json({ success: true, data: Object.values(itemSummary).sort((a, b) => b.qtySold - a.qtySold) });
  } catch (error) { res.status(500).json({ success: false }); }
});

// ==========================================
// RIWAYAT STOK, CCTV, & KELOLA TIM KASIR/SUPERVISOR
// ==========================================
app.delete('/api/stock-history/:id', async (req, res) => {
  const { id } = req.params;
  const cashier = req.query.cashier || 'Admin Toko';
  try {
    const history = await prisma.stockHistory.findUnique({ where: { id: parseInt(id) } });
    if (!history) return res.json({ success: false });
    await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id: history.productId }, data: { stock: { decrement: history.qtyAdded } } });
      await tx.stockHistory.delete({ where: { id: parseInt(id) } });
      await tx.auditLog.create({
        data: {
          action: 'BATAL_STOK',
          description: `Membatalkan masuknya ${history.productName} sebanyak ${history.qtyAdded} Pcs`,
          cashierName: cashier
        }
      });
    });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.get('/api/audit-logs', async (req, res) => {
  try {
    const logs = await prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ success: true, data: logs });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.get('/api/cashiers', async (req, res) => {
  try { res.json({ success: true, data: await prisma.cashier.findMany({ orderBy: { id: 'asc' } }) }); }
  catch (error) { res.status(500).json({ success: false }); }
});

app.post('/api/cashiers', async (req, res) => {
  const { name, pin, role } = req.body;
  const cleanRole = role === 'supervisor' ? 'supervisor' : 'kasir';
  try {
    res.json({ success: true, data: await prisma.cashier.create({ data: { name, pin: String(pin), role: cleanRole } }) });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.put('/api/cashiers/:id/role', async (req, res) => {
  const { id } = req.params;
  const { role } = req.body;
  const cleanRole = role === 'supervisor' ? 'supervisor' : 'kasir';
  try {
    const updated = await prisma.cashier.update({
      where: { id: parseInt(id) },
      data: { role: cleanRole }
    });
    res.json({ success: true, data: updated });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.delete('/api/cashiers/:id', async (req, res) => {
  try {
    await prisma.cashier.delete({ where: { id: parseInt(req.params.id) } });
    res.json({ success: true });
  } catch (error) { res.status(500).json({ success: false }); }
});

app.get('/', (req, res) => { res.send('Server Normal 🚀'); });
app.listen(PORT, () => { console.log(`🚀 Server berjalan di Port ${PORT}`); });

export default app;
