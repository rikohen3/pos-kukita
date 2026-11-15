const SERVER_URL = 'https://pos-kukita.vercel.app';

function posApp() {
    return {
        activeCashier: null, loginPin: '', cashiersList: [], newCashierName: '', newCashierPin: '',
        currentTab: 'pos', categories: ['Semua'], selectedCategory: 'Semua', searchQuery: '', masterSearchQuery: '', cart: [], products: [], 
        showMobileCart: false, showPaymentModal: false, paymentStep: 'input', paymentMethod: 'Tunai', 
        cashReceived: '', mixCash: '', isProcessing: false, isLoading: true, lastTx: null, isCustomPackage: false, 
        currentTime: new Date().toLocaleString('id-ID'),
        
        cleanNotes(s) { return s ? s.replace(/\[RTR:.*?\]/g, '').trim() : ''; },

        isPaket(items) { 
            if (!items) return false;
            return items.some(i => i.price % 100 !== 0); 
        },
        
        expCat: 'Pembayaran Vendor (Kue / Stok)', expDesc: '', expAmount: '', expMethod: 'Tunai',
        reportData: { revenue: 0, revenueCash: 0, revenueQris: 0, piutang: 0, grossProfit: 0, expenses: 0, expCash: 0, expTransfer: 0, transactions: 0, netProfit: 0, salesHistory: [], stockHistory: [], vendorHistory: [] }, 
        customerName: '', itemReports: [], reportPeriod: 'today', startDate: '', endDate: '', reportSubTab: 'ringkasan',
        oldPin: '', newPin: '', isPrintingReceipt: false, isPrintingCatalog: false,
        showAddProductModal: false, showEditProductModal: false, options: { categories: [], suppliers: [] }, 
        newProduct: { name: '', categoryId: '', supplierId: '', buyPrice: '', sellPrice: '', stock: '', image: '' },
        editProductData: { id: '', name: '', categoryId: '', supplierId: '', buyPrice: '', sellPrice: '', image: '' },
        
        showDetailModal: false, selectedTx: null, selectedTxCart: [],
        showEditStockModal: false, editStockData: { product: null, newStock: '', reason: '', notes: '' },
        saldoAwalLaci: 0,
        packageTotal: 0, productSortBy: 'name_asc', poList: [], piutangList: [], showPoModal: false,
        poForm: { name: '', phone: '', pickupDate: '', shippingCost: '', dp: '', paymentMethod: 'Tunai', notes: '' },

        restockSupplierId: '', restockSupplierName: '', restockCart: [], restockDiscount: '', restockTambahan: '', restockMethod: 'Tunai', restockNotes: '', isPrintingVendor: false, lastVendorTx: null,
        restockStockAddedPagi: false, pendingDrafts: [], auditLogs: [],

        async init() {
            setTimeout(() => { lucide.createIcons(); }, 100);
            setInterval(() => { this.currentTime = new Date().toLocaleString('id-ID'); }, 1000);
            this.$watch('currentTab', () => { setTimeout(() => { lucide.createIcons(); }, 50); });
            this.$watch('showMobileCart', () => { setTimeout(() => { lucide.createIcons(); }, 10); }); 
            await this.fetchCashiers(); 
            await this.fetchCatalog();
        },

        async fetchAuditLogs() {
            try {
                const res = await fetch(`${SERVER_URL}/api/audit-logs`);
                const result = await res.json();
                if (result.success) this.auditLogs = result.data;
            } catch(e) {}
        },

        hasDraft(supId) { return localStorage.getItem('draft_restock_' + supId) !== null; },
        
        updatePendingDrafts() {
            if (!this.options || !this.options.suppliers) return;
            this.pendingDrafts = this.options.suppliers.filter(sup => {
                return localStorage.getItem('draft_restock_' + sup.id) !== null;
            });
        },

        viewTransactionDetail(tx) {
            this.selectedTx = tx;
            let reconstructedCart = [];
            if (tx.items) {
                const parts = tx.items.split(', ');
                reconstructedCart = parts.map(p => {
                    let name = p.trim();
                    let qty = 1;
                    const match = p.match(/(.*) \(x(\d+)\)/);
                    if (match) { name = match[1].trim(); qty = parseInt(match[2]); }
                    let foundProduct = this.products.find(prod => prod.name === name);
                    let price = foundProduct ? foundProduct.price : 0;
                    return { name: name, qty: qty, price: price };
                });
            }
            this.selectedTxCart = reconstructedCart;
            this.showDetailModal = true;
            setTimeout(() => { lucide.createIcons(); }, 10);
        },

        isStockOld(product) {
            if(!product.lastRestock || product.stock <= 0) return false;
            const hours = (new Date() - new Date(product.lastRestock)) / (1000 * 60 * 60);
            const cat = (product.category || '').toLowerCase();
            let limit = 24; 
            if (cat.includes('minum') || cat.includes('cair')) limit = 24 * 30; 
            else if (cat.includes('kering') || cat.includes('snack') || cat.includes('keripik')) limit = 24 * 14; 
            return hours > limit;
        },
        
        formatDateShort(d) {
            if (!d) return '-';
            const date = new Date(d);
            return date.toLocaleDateString('id-ID', {day: 'numeric', month: 'short'}) + ' ' + date.toLocaleTimeString('id-ID', {hour: '2-digit', minute:'2-digit'});
        },
        
        async resetStockAge(id, name) {
            if(!confirm(`Perbarui umur kue ${name}?\n\nTanggal masuk kue ini akan di-reset menjadi hari ini sehingga peringatan kadaluarsa hilang.`)) return;
            try {
                const res = await fetch(`${SERVER_URL}/api/products/${id}/reset-age`, { method: 'PUT' });
                if ((await res.json()).success) { this.fetchCatalog(); }
            } catch(e) {}
        },

        restorePrices() {
            if(this.isCustomPackage) {
                this.isCustomPackage = false;
                this.packageTotal = 0;
                this.customerName = '';
                this.cart.forEach(item => {
                    const prod = this.products.find(p => p.id === item.id && p.type === item.type);
                    if(prod) item.price = prod.price;
                });
            }
        },

        async editSaldoAwal() {
            const sandi = prompt("🔒 SET SALDO AWAL\nMasukkan PIN Admin untuk mengubah modal laci:"); 
            if (!sandi) return;
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Salah.");
                
                let tglTarget = new Date();
                if (this.currentTab === 'laporan' && this.reportPeriod === 'custom' && this.startDate) {
                    tglTarget = new Date(this.startDate);
                }
                const strDate = tglTarget.getFullYear() + '-' + String(tglTarget.getMonth() + 1).padStart(2, '0') + '-' + String(tglTarget.getDate()).padStart(2, '0');
                
                const currentVal = parseInt(localStorage.getItem('saldo_laci_' + strDate)) || 0;
                const inputStr = prompt(`💰 MASUKKAN SALDO AWAL LACI\nTanggal Laporan: ${strDate}\nKetik jumlah uang kas di laci pagi ini:`, currentVal);
                
                if (inputStr === null || inputStr.trim() === "") return;
                const nominal = parseInt(inputStr);
                if (isNaN(nominal) || nominal < 0) return alert('Nominal tidak valid!');
                
                this.saldoAwalLaci = nominal;
                localStorage.setItem('saldo_laci_' + strDate, this.saldoAwalLaci);
                alert(`✅ Saldo Awal berhasil disimpan khusus untuk tanggal ${strDate}!`);
            } catch (e) { alert('Gagal memverifikasi PIN.'); }
        },

        async fetchCashiers() { 
            try { 
                const res = await fetch(`${SERVER_URL}/api/cashiers`); 
                const data = await res.json(); 
                if(data.success) this.cashiersList = data.data; 
            } catch(e){} 
        },
        
        async login() {
            if(!this.loginPin) return;
            if (this.loginPin === '030388' || this.loginPin === '100515' || this.loginPin === '1919') { 
                this.activeCashier = 'Admin Toko'; this.loginPin = ''; setTimeout(() => lucide.createIcons(), 50); 
                await this.fetchCashiers(); await this.fetchCatalog(); return; 
            }
            const found = this.cashiersList.find(c => c.pin === this.loginPin);
            if (found) { 
                this.activeCashier = found.name; this.loginPin = ''; setTimeout(() => lucide.createIcons(), 50); return; 
            }
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: this.loginPin }) });
                if ((await resPin.json()).success) { 
                    this.activeCashier = 'Admin Toko'; this.loginPin = ''; setTimeout(() => lucide.createIcons(), 50); return; 
                }
            } catch(e){}
            alert('❌ Akses Ditolak!'); this.loginPin = '';
        },
        
        logout() { this.activeCashier = null; this.currentTab = 'pos'; },
        
        async fetchCatalog() {
            this.isLoading = true;
            try {
                const res = await fetch(`${SERVER_URL}/api/catalog`); const result = await res.json();
                if(result.success) {
                    const prodList = result.data.products.map(p => {
                        return { 
                            id: p.id, name: p.name, category: p.category.name, supplier: p.supplier.name, supplierId: p.supplier.id, 
                            price: p.sellPrice, buyPrice: p.buyPrice, stock: p.stock, image: p.image || null, 
                            icon: p.category.name.includes('Minuman') ? '🍹' : '🍩', type: 'product',
                            lastRestock: p.lastRestock // <-- Ditarik dari Database Online
                        };
                    });
                    const pkgList = result.data.packages.map(p => ({ id: p.id, name: p.name, category: 'Paket', supplier: 'Kombinasi Supplier', supplierId: null, price: p.sellPrice, stock: 999, image: p.image || null, icon: '🎁', type: 'package' }));
                    this.products = [...prodList, ...pkgList]; 
                    this.categories = ['Semua', ...Array.from(new Set(this.products.map(p => p.category)))];
                }
            } catch (e) {} finally { this.isLoading = false; setTimeout(() => { lucide.createIcons(); }, 10); }
        },

        get filteredProducts() { 
            return this.products.filter(p => { 
                const matchCat = this.selectedCategory === 'Semua' || p.category === this.selectedCategory; 
                const matchSearch = p.name.toLowerCase().includes(this.searchQuery.toLowerCase()); 
                return matchCat && matchSearch; 
            }); 
        },
        
        get filteredMasterProducts() { 
            let filtered = this.products.filter(p => p.name.toLowerCase().includes(this.masterSearchQuery.toLowerCase())); 
            if (this.productSortBy === 'stock_desc') { 
                filtered.sort((a, b) => (b.stock || 0) - (a.stock || 0)); 
            } else if (this.productSortBy === 'stock_asc') { 
                filtered.sort((a, b) => (a.stock || 0) - (b.stock || 0)); 
            } else { 
                filtered.sort((a, b) => a.name.localeCompare(b.name)); 
            }
            return filtered;
        },
        
        addToCart(product) { 
            this.restorePrices(); 
            const itemToAdd = { ...product, cartItemId: Date.now() + Math.random(), qty: 1 }; 
            const existing = this.cart.find(item => item.id === product.id && item.type === product.type && item.price === product.price); 
            if (existing) { existing.qty++; } else { this.cart.unshift(itemToAdd); } 
        },
        
        increaseQty(index) { this.restorePrices(); this.cart[index].qty++; },
        decreaseQty(index) { this.restorePrices(); if (this.cart[index].qty > 1) this.cart[index].qty--; else this.removeFromCart(index); },
        removeFromCart(index) { this.restorePrices(); this.cart.splice(index, 1); },
        validateQty(index) { this.restorePrices(); let val = parseInt(this.cart[index].qty); if (isNaN(val) || val < 1) val = 1; this.cart[index].qty = val; },

        editItemPrice(index) {
            if (this.isCustomPackage) return alert('❌ Harga tidak bisa diubah satuan karena sedang terikat dalam mode Paket Custom. Batalkan paket terlebih dahulu jika ingin ubah harga satuan.');
            
            const item = this.cart[index];
            // Tambahan: Menampilkan informasi Harga Modal di pop-up agar kasir tahu batas bawahnya
            const inputPrice = prompt(`✏️ UBAH HARGA MANUAL\n\nProduk: ${item.name}\nHarga Modal: ${this.formatRupiah(item.buyPrice || 0)}\n\nMasukkan harga khusus / baru untuk item ini:`, item.price);
            
            if (inputPrice === null || inputPrice.trim() === "") return;
            const newPrice = parseInt(inputPrice);
            if (isNaN(newPrice) || newPrice < 0) return alert('❌ Nominal tidak valid!');
            
            // SABUK PENGAMAN: Blokir jika harga baru di bawah harga modal
            if (newPrice < (item.buyPrice || 0)) {
                return alert(`❌ HARGA TERLALU MURAH!\n\nHarga jual (Rp ${newPrice}) tidak boleh lebih rendah dari harga modal (Rp ${item.buyPrice || 0}).\nSistem otomatis menolak transaksi rugi.`);
            }
            
            this.cart[index].price = newPrice;
        },
        
        get total() { return this.isCustomPackage ? this.packageTotal : this.cart.reduce((sum, item) => sum + (item.price * item.qty), 0); },
        get totalQty() { return this.cart.reduce((sum, item) => sum + item.qty, 0); },
        get change() { return parseFloat(this.cashReceived || 0) - this.total; },
        formatRupiah(number) { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(number); },
        
        setCustomPrice() { 
            if (this.cart.length === 0) return alert('Keranjang kosong!'); 
            const qtyStr = prompt('📦 SET HARGA PAKET\nJumlah Kotak?', '1'); if (!qtyStr) return; const qtyBox = parseInt(qtyStr); if (isNaN(qtyBox) || qtyBox <= 0) return alert('Tidak valid!');
            const priceStr = prompt(`Harga Per Kotak?`, '0'); if (!priceStr) return; const pricePerBox = parseFloat(priceStr); if (isNaN(pricePerBox) || pricePerBox < 0) return alert('Tidak valid!');
            const newTotal = qtyBox * pricePerBox;
            const inputNama = prompt(`Nama Pemesan:`, ''); let namaPemesan = inputNama ? inputNama.trim() + " - " : "Pesanan Umum - ";
            this.customerName = `${namaPemesan}${qtyBox} Kotak`; 
            this.isCustomPackage = true; 
            this.packageTotal = newTotal; 
            
            let originalTotal = 0; this.cart.forEach(item => { const prod = this.products.find(p => p.id === item.id && p.type === item.type); originalTotal += ((prod ? prod.price : item.price) * item.qty); });
            if (originalTotal > 0) {
                const ratio = newTotal / originalTotal; let runningTotal = 0; 
                for (let i = 0; i < this.cart.length; i++) { 
                    const prod = this.products.find(p => p.id === this.cart[i].id && p.type === this.cart[i].type); const normalPrice = prod ? prod.price : this.cart[i].price;
                    if (i === this.cart.length - 1) { this.cart[i].price = Math.round((newTotal - runningTotal) / this.cart[i].qty); } 
                    else { const newPrice = Math.round(normalPrice * ratio); this.cart[i].price = newPrice; runningTotal += (newPrice * this.cart[i].qty); } 
                } 
            }
            alert(`✅ SET BERHASIL! Silakan klik BAYAR ATAU SIMPAN PO.`);
        },
        
        openPayment() { 
            let stokKurang = false; 
            let namaBarangKurang = '';
            
            for (let item of this.cart) {
                if (item.type === 'product') {
                    const prod = this.products.find(p => p.id === item.id && p.type === item.type);
                    if (prod && item.qty > Number(prod.stock || 0)) { 
                        stokKurang = true; 
                        namaBarangKurang = item.name; 
                        break; 
                    }
                }
            }
            
            if (stokKurang) { 
                return alert(`❌ STOK TIDAK CUKUP!\n\nSisa stok fisik '${namaBarangKurang}' di etalase tidak mencukupi untuk dijual hari ini.\n\n💡 Jika ini pesanan untuk besok/lusa, silakan gunakan tombol "Simpan sbg PO".`); 
            }
            
            this.cashReceived = ''; 
            this.mixCash = ''; 
            this.paymentMethod = 'Tunai'; 
            this.paymentStep = 'input'; 
            this.showPaymentModal = true; 
            
            setTimeout(() => { lucide.createIcons(); }, 10); 
        },
        
        closePayment() { 
            if (this.paymentStep === 'success') { 
                this.resetCart(); 
            } else { 
                this.showPaymentModal = false; 
            } 
        },
        
        async processTransaction() {
            let totalBelanja = this.total; let qtyBelanja = this.totalQty; let uangMasuk = 0;
            if (this.paymentMethod === 'Tunai') { uangMasuk = parseFloat(this.cashReceived) || totalBelanja; } 
            else if (this.paymentMethod === 'Mix') { uangMasuk = parseFloat(this.mixCash) || 0; if (uangMasuk <= 0 || uangMasuk >= totalBelanja) return alert('❌ Nominal Tunai Mix tidak valid!'); } 
            else if (this.paymentMethod === 'Piutang') { if (!this.customerName) return alert('❌ Nama Pemesan WAJIB diisi untuk kasbon!'); uangMasuk = 0; }

            this.isProcessing = true;
            let uangKembali = this.paymentMethod === 'Tunai' ? (uangMasuk - totalBelanja) : 0;
            let keranjangFix = JSON.parse(JSON.stringify(this.cart));
            let mappedCart = this.cart.map(item => ({ id: item.id, type: item.type, qty: item.qty, price: item.price }));
            let finalName = this.customerName ? `${this.customerName} [Kasir: ${this.activeCashier}]` : `[Kasir: ${this.activeCashier}]`;

            const payload = { cart: mappedCart, paymentMethod: this.paymentMethod, cashReceived: uangMasuk, totalAmount: totalBelanja, isPackage: this.isCustomPackage, customerName: finalName };
            
            try {
                const res = await fetch(`${SERVER_URL}/api/checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                const result = await res.json();
                if (result.success) { 
                    this.lastTx = { invoice: result.data.invoice, date: new Date().toLocaleString('id-ID'), cart: keranjangFix, total: totalBelanja, cash: uangMasuk, change: uangKembali, isPackage: this.isCustomPackage, method: this.paymentMethod, totalQty: qtyBelanja }; 
                    this.paymentStep = 'success'; this.fetchCatalog();
                } else alert('Gagal.');
            } catch (e) { alert('Error.'); } finally { this.isProcessing = false; }
        },

        openPoForm() { this.poForm = { name: this.customerName || '', phone: '', pickupDate: '', shippingCost: '', dp: '', paymentMethod: 'Tunai', notes: '' }; this.showPoModal = true; setTimeout(() => { lucide.createIcons(); }, 10); },
        
        async fetchOrders() { try { const res = await fetch(`${SERVER_URL}/api/orders`); const data = await res.json(); if (data.success) { this.poList = data.data; setTimeout(() => { lucide.createIcons(); }, 10); } } catch (error) {} },
        
        async fetchPiutang() { try { const res = await fetch(`${SERVER_URL}/api/piutang`); const result = await res.json(); if(result.success) { this.piutangList = result.data; setTimeout(() => { lucide.createIcons(); }, 10); } } catch(e) {} },
        
        isPast(dateString) { return new Date(dateString) < new Date(); },

        async submitPo() {
            if (!this.poForm.name || !this.poForm.pickupDate) return alert('Nama dan Waktu Pengambilan Wajib Diisi!');
            this.isProcessing = true;
            let mappedCart = this.cart.map(item => ({ id: item.id, type: item.type, qty: item.qty, price: item.price }));
            const payload = { customerName: this.poForm.name, customerPhone: this.poForm.phone, pickupDate: this.poForm.pickupDate, shippingCost: this.poForm.shippingCost, downPayment: this.poForm.dp, paymentMethod: this.poForm.paymentMethod, notes: this.poForm.notes, cashierName: this.activeCashier, cart: mappedCart, totalAmount: this.total };

            try {
                const res = await fetch(`${SERVER_URL}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                const result = await res.json();
                if (result.success) { alert('✅ BUKU PESANAN TERSIMPAN!\nStok barang belum dipotong. Anda bisa mengeceknya di menu Buku Pesanan.'); this.showPoModal = false; this.resetCart(); this.fetchOrders(); } else { alert('Gagal menyimpan PO.'); }
            } catch (e) {} finally { this.isProcessing = false; }
        },

        async completeOrder(order) {
            const remaining = (order.totalAmount + order.shippingCost) - order.downPayment;
            let method = order.paymentMethod || 'Tunai';

            if (remaining > 0) {
                const inputMethod = prompt(`💰 PELUNASAN KUE\n\nPesanan ini memiliki sisa tagihan: Rp ${new Intl.NumberFormat('id-ID').format(remaining)}\n\nSisa tagihan ini diselesaikan menggunakan metode apa?\nKetik "1" untuk TUNAI\nKetik "2" untuk QRIS / Transfer\nKetik "3" untuk KASBON / PIUTANG INSTANSI`, '1');
                if (inputMethod === null) return;
                if (inputMethod === '3') { method = 'Piutang'; } else { method = inputMethod === '2' ? 'QRIS' : 'Tunai'; }
            }

            if (!confirm(`⚠️ Selesaikan pesanan ${order.customerName}?\n\n- Stok fisik kue akan otomatis dipotong hari ini.\n- Jika ada sisa tagihan/piutang, akan masuk ke laporan hari ini.`)) return;

            this.isProcessing = true;
            try {
                const res = await fetch(`${SERVER_URL}/api/orders/${order.id}/complete`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paymentMethod: method }) });
                const result = await res.json();
                if (result.success) {
                    const prefix = method === 'Piutang' ? 'TAGIHAN' : 'LUNAS';
                    this.lastTx = { invoice: `${prefix}-${order.invoice} (${order.customerName})`, date: new Date().toLocaleString('id-ID'), cart: order.items.map(i => ({ name: i.product ? i.product.name : i.package.name, qty: i.qty, price: i.price })), total: remaining, cash: method === 'Tunai' ? remaining : 0, change: 0, isPackage: false, method: method, totalQty: order.items.reduce((sum, i) => sum + i.qty, 0) };
                    this.paymentStep = 'success'; this.showPaymentModal = true; this.fetchOrders(); this.fetchCatalog();
                } else alert('Gagal memproses pesanan.');
            } catch (e) {} finally { this.isProcessing = false; }
        },

        async deleteOrder(id, name) {
            const sandi = prompt(`🔒 HAPUS PESANAN\n\nMasukkan PIN Admin Anda untuk menghapus pesanan atas nama ${name}:`); if (!sandi) return;
            const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
            if (!(await resPin.json()).success) return alert("❌ Akses ditolak! Password salah.");
            if (!confirm('Yakin ingin membatalkan dan menghapus pesanan ini dari buku?')) return;
            try {
                const res = await fetch(`${SERVER_URL}/api/orders/${id}`, { method: 'DELETE' });
                if ((await res.json()).success) { alert('Pesanan dibatalkan.'); this.fetchOrders(); }
            } catch (e) {}
        },

        resetCart() { this.cart = []; this.isCustomPackage = false; this.packageTotal = 0; this.customerName = ''; this.showPaymentModal = false; this.paymentStep = 'input'; this.showMobileCart = false; },

        printPO(order) {
            let mappedCart = order.items.map(i => ({ name: i.product ? i.product.name : i.package.name, qty: i.qty, price: i.price }));
            this.lastTx = {
                invoice: order.invoice,
                date: new Date(order.pickupDate).toLocaleString('id-ID'),
                cart: mappedCart,
                total: order.totalAmount + order.shippingCost,
                cash: order.downPayment, 
                change: 0,
                isPackage: this.isPaket(mappedCart),
                method: order.paymentMethod || 'Tunai',
                totalQty: order.items.reduce((sum, i) => sum + i.qty, 0),
                isPO: true, 
                shippingCost: order.shippingCost,
                downPayment: order.downPayment,
                remaining: (order.totalAmount + order.shippingCost) - order.downPayment
            };
            this.printReceipt();
        },

        loadDraftSupplier() {
            if(this.restockSupplierId) {
                const selectedSup = this.options.suppliers.find(s => s.id == this.restockSupplierId);
                this.restockSupplierName = selectedSup ? selectedSup.name : '';
            } else {
                this.restockSupplierName = '';
            }

            this.restockCart = []; this.restockDiscount = ''; this.restockNotes = '';
            this.restockStockAddedPagi = false;

            if(!this.restockSupplierId) return;
            const savedDraft = localStorage.getItem(`draft_restock_${this.restockSupplierId}`);
            if(savedDraft) {
                try {
                    const parsed = JSON.parse(savedDraft);
                    this.restockCart = parsed.cart || [];
                    this.restockDiscount = parsed.discount || '';
                    this.restockTambahan = parsed.tambahan || '';
                    this.restockMethod = parsed.method || 'Tunai';
                    this.restockNotes = parsed.notes || '';
                    if (this.restockCart.some(i => i.alreadyInStock)) {
                        this.restockStockAddedPagi = true;
                    }
                } catch(e) {}
            }
        },
        
        saveDraftLocally() {
            if(!this.restockSupplierId) return;
            if(this.restockCart.length === 0 && !this.restockDiscount && !this.restockNotes) {
                localStorage.removeItem(`draft_restock_${this.restockSupplierId}`);
            } else {
                const draftData = { cart: this.restockCart, discount: this.restockDiscount, tambahan: this.restockTambahan, method: this.restockMethod, notes: this.restockNotes };
                localStorage.setItem(`draft_restock_${this.restockSupplierId}`, JSON.stringify(draftData));
            }
            this.updatePendingDrafts();
        },

        addToRestockCart(product) { 
            if(!product.buyPrice || product.buyPrice <= 0) return alert('❌ Harga Modal produk ini masih 0 atau belum diisi. Silakan edit terlebih dahulu di menu Master Produk!');
            const existing = this.restockCart.find(item => item.id === product.id && !item.alreadyInStock); 
            if (existing) { existing.qty++; } else { this.restockCart.unshift({ ...product, qty: 1, returQty: 0, alreadyInStock: false }); } 
            this.saveDraftLocally();
        },
        
        updateRestockQty(index, diff) {
            if(this.restockCart[index].alreadyInStock) return alert('Barang ini sudah masuk ke stok fisik pagi. Jumlahnya tidak bisa dikurangi dari draft.');
            if(diff < 0 && this.restockCart[index].qty <= 0) return;
            this.restockCart[index].qty += diff;
            this.saveDraftLocally();
        },
        
        setRestockQty(index, val) {
            if(this.restockCart[index].alreadyInStock) return alert('Barang ini sudah masuk ke stok fisik pagi.');
            let num = parseInt(val); if(isNaN(num) || num < 0) num = 0;
            this.restockCart[index].qty = num;
            this.saveDraftLocally();
        },

        updateReturQty(index, diff) {
            let item = this.restockCart[index];
            if(!item.returQty) item.returQty = 0;
            let newVal = item.returQty + diff;
            if(newVal < 0) newVal = 0;
            if(newVal > item.qty) return alert('Jumlah retur tidak boleh lebih besar dari jumlah barang masuk!');
            item.returQty = newVal;
            this.saveDraftLocally();
        },

        validateReturQty(index) {
            let item = this.restockCart[index];
            let val = parseInt(item.returQty);
            if(isNaN(val) || val < 0) val = 0;

            const prod = this.products.find(p => p.id === item.id);
            const currentStock = prod ? prod.stock : 0;
            if (val > (item.qty + currentStock)) {
                alert('❌ STOK FISIK KUE TIDAK CUKUP!\n\nJumlah retur tidak boleh melebihi sisa stok yang ada di etalase toko.');
                val = item.qty + currentStock;
            }

            item.returQty = val;
            this.saveDraftLocally();
        },

        async removeRestockItem(index) {
            if(this.isProcessing) return;
            let item = this.restockCart[index];
            
            if(item.alreadyInStock) {
                const sandi = prompt(`🔒 HAPUS DARI DRAFT\n\nBarang ini sudah masuk etalase pagi tadi. Masukkan PIN Admin untuk menghapusnya dari nota sekaligus menarik kembali stok ${item.name} (${item.qty} pcs):`);
                if (!sandi) return;
                
                this.isProcessing = true;
                try {
                    const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                    if (!(await resPin.json()).success) {
                        this.isProcessing = false;
                        return alert("❌ Akses ditolak! PIN Salah.");
                    }
                } catch(e) { this.isProcessing = false; return alert("Gagal verifikasi PIN."); }

                const prod = this.products.find(p => p.id === item.id);
                if (prod) {
                    const newStock = prod.stock - item.qty;
                    try {
                        await fetch(`${SERVER_URL}/api/products/${item.id}/stock-v2`, {
                            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newStock: newStock >= 0 ? newStock : 0 })
                        });
                    } catch(e) {}
                }
                alert(`✅ Barang ${item.name} batal diterima. Stok etalase telah ditarik kembali.`);
                this.isProcessing = false;
            }
            
            this.restockCart.splice(index, 1);
            this.saveDraftLocally();
            this.fetchCatalog(); 
        },

        get restockTotal() { 
            return this.restockCart.reduce((sum, i) => sum + ((i.buyPrice || 0) * (i.qty - (i.returQty || 0))), 0); 
        },
        get restockGrandTotal() { return this.restockTotal - (parseInt(this.restockDiscount) || 0) + (parseInt(this.restockTambahan) || 0); },
        
        async submitRestock(isPrintingMalam) {
            if(this.restockCart.length === 0) return alert('Keranjang penerimaan kosong!');
            if(!this.restockSupplierId) return alert('Silakan pilih Supplier/Vendor terlebih dahulu!');
            
            const selectedSup = this.options.suppliers.find(s => s.id == this.restockSupplierId);
            this.restockSupplierName = selectedSup ? selectedSup.name : 'Vendor Tidak Diketahui';

            // KONFIRMASI TANPA PIN ADMIN (Agar Kasir Bisa Akses dengan Namanya Sendiri)
            const aksi = isPrintingMalam ? "TUTUP NOTA MALAM (Bayar & Cetak)" : "SIMPAN DRAFT PAGI (Tambah Stok)";
            if (!confirm(`⚠️ KONFIRMASI: ${this.activeCashier}\n\nAnda akan melakukan proses: ${aksi}\n\nApakah data kue, diskon, dan retur sudah benar?`)) return;

            this.isProcessing = true;
            try {
                let hasNewItems = this.restockCart.some(item => !item.alreadyInStock);
                
                if (!isPrintingMalam) {
                    // CEGAH BENTROK: Kasir centang "Koreksi Stok" tapi klik "Simpan Draft"
                    if (this.restockStockAddedPagi) {
                        this.isProcessing = false;
                        return alert('❌ GAGAL MENYIMPAN!\n\nAnda mencentang "Koreksi Stok" (yang artinya stok sudah ditambah manual sebelumnya).\n\nJika ingin SISTEM MENAMBAH STOK OTOMATIS, silakan hilangkan centangnya, lalu klik lagi tombol Simpan Draft Pagi.');
                    }

                    if (!hasNewItems) {
                        this.isProcessing = false;
                        return alert('Semua barang di keranjang ini sudah masuk ke stok fisik. Silakan klik Tutup Nota Malam jika ingin mencetak dan membayar.');
                    }
                    
                    for (let item of this.restockCart) {
                        if (!item.alreadyInStock) {
                            const prod = this.products.find(p => p.id === item.id);
                            if (prod) {
                                const jumlahBersih = item.qty - (item.returQty || 0);
                                const newStock = prod.stock + jumlahBersih;
                                await fetch(`${SERVER_URL}/api/products/${item.id}/stock-v2`, { 
                                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newStock }) 
                                });
                                item.alreadyInStock = true;
                                localStorage.setItem('last_restock_date_' + item.id, new Date().toISOString());
                            }
                        }
                    }
                    this.restockStockAddedPagi = true;
                    this.saveDraftLocally();
                    alert('✅ STOK BERTAMBAH!\nBarang sudah masuk etalase aplikasi (sudah dikurangi retur). Tersimpan di Draft untuk dibayar nanti malam.');
                    
                    this.restockSupplierId = '';
                    this.restockSupplierName = '';
                    this.restockCart = [];
                    this.restockDiscount = '';
                    this.restockTambahan = '';
                    this.restockNotes = '';
                    this.restockStockAddedPagi = false;
                    
                    this.fetchCatalog();
                    this.isProcessing = false;
                    return;
                }

                if (isPrintingMalam) {
                    if (this.restockStockAddedPagi) {
                        this.restockCart.forEach(item => item.alreadyInStock = true);
                    }

                    // Kirim stok bersih (Net) ke server agar laporan akuntansi 100% akurat
                    const payloadItems = this.restockCart.map(item => ({
                        ...item,
                        qty: item.qty - (item.returQty || 0)
                    })).filter(item => item.qty !== 0 || (item.returQty && item.returQty > 0));

                    // Buat Catatan Rahasia (Secret Note) untuk menyimpan memori retur ke Server
                    let returStrings = [];
                    this.restockCart.forEach(item => {
                        if (item.returQty && item.returQty > 0) {
                            returStrings.push(`${item.id || item.name}=${item.returQty}`);
                        }
                    });
                    let secretReturNote = returStrings.length > 0 ? ` [RTR:${returStrings.join(',')}]` : '';

                    let stokAsli = {};
                    for (let item of this.restockCart) {
                        if (this.restockStockAddedPagi || item.alreadyInStock) {
                            const prod = this.products.find(p => p.id === item.id);
                            if (prod) {
                                // TAMBAHKAN BARIS INI: Pastikan jumlah retur terbaca (jika kosong, anggap 0)
                                let jumlahRetur = item.returQty ? parseInt(item.returQty) : 0;
            
                                // PERBAIKAN: Kurangi stok utuh pagi dengan jumlah retur malam
                                stokAsli[item.id] = prod.stock - jumlahRetur; 
                            }
                        }
                    }

                    const payload = { 
                        supplierId: this.restockSupplierId, 
                        supplierName: this.restockSupplierName, 
                        items: payloadItems, 
                        discount: this.restockDiscount, 
                        tambahan: this.restockTambahan,
                        paymentMethod: this.restockMethod, 
                        notes: (this.cleanNotes(this.restockNotes) + secretReturNote).trim(), 
                        printNow: true, 
                        cashierName: this.activeCashier // <-- TAMBAHAN BARU: Kirim nama kasir ke server
                    };
                    
                    const res = await fetch(`${SERVER_URL}/api/restock`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                    const result = await res.json();
                    
                    if(result.success) {
                        for (let idKue in stokAsli) {
                            try {
                                await fetch(`${SERVER_URL}/api/products/${idKue}/stock-v2`, { 
                                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newStock: stokAsli[idKue] }) 
                                });
                            } catch(e) {}
                        }
                        
                        for (let item of this.restockCart) {
                            if (!item.alreadyInStock) { localStorage.setItem('last_restock_date_' + item.id, new Date().toISOString()); }
                        }

                        const savedCartForReceipt = JSON.parse(JSON.stringify(this.restockCart));
                        this.lastVendorTx = { invoice: result.data.invoice, date: new Date().toLocaleString('id-ID'), supplier: this.restockSupplierName, cart: savedCartForReceipt, total: this.restockTotal, discount: parseInt(this.restockDiscount) || 0, tambahan: parseInt(this.restockTambahan) || 0, grandTotal: result.data.grandTotal, method: this.restockMethod, notes: this.cleanNotes(this.restockNotes) };
                        alert(`✅ NOTA LUNAS DITUTUP!\nPengeluaran kas sudah tercatat otomatis.`);
                        
                        localStorage.removeItem(`draft_restock_${this.restockSupplierId}`);
                        
                        this.restockSupplierId = '';
                        this.restockSupplierName = '';
                        this.restockCart = [];
                        this.restockDiscount = '';
                        this.restockTambahan = '';
                        this.restockNotes = '';
                        this.restockStockAddedPagi = false;
                        this.updatePendingDrafts(); 
                        
                        // PERBAIKAN: Gunakan await agar layar selesai menghitung potongannya dulu
                        await this.fetchReport();
                        await this.fetchCatalog(); 
                        
                        // BARU MUNCULKAN JENDELA PRINT SETELAH ANGKA LAYAR BERUBAH
                        this.isPrintingVendor = true;
                        setTimeout(() => { window.print(); setTimeout(() => { this.isPrintingVendor = false; }, 3000); }, 500); 
                    } else {
                        alert('Gagal menyimpan!\nAlasan Server: ' + (result.message || 'Error Database Tidak Dikenal'));
                    }
                }
            } catch(e) { alert('Error koneksi.'); }
            finally { this.isProcessing = false; }
        },

        reprintVendorNota(notaDetail) {
            // Membongkar (Parse) Catatan Rahasia untuk merekonstruksi rincian Retur
            let returMap = {};
            if (notaDetail.keteranganManual) {
                const match = notaDetail.keteranganManual.match(/\[RTR:(.*?)\]/);
                if (match && match[1]) {
                    const pairs = match[1].split(',');
                    pairs.forEach(p => {
                        const [idOrName, qty] = p.split('=');
                        returMap[idOrName] = parseInt(qty);
                    });
                }
            }

            const reconstructedCart = notaDetail.cart.map(c => {
                let name = c.name;
                let id = c.id || c[0];
                let netQty = c.qty || c[1];
                let buyPrice = c.buyPrice || c[2];

                if (!name) {
                    const prod = this.products.find(p => p.id === id);
                    name = prod ? prod.name : 'Produk';
                }

                // Ambil data retur dari kapsul rahasia, jika ada
                let returQty = returMap[id] || returMap[name] || 0;

                return { 
                    id: id,
                    name: name, 
                    // Karena tabel butuh Total Awal (Net + Retur), kita jumlahkan kembali
                    qty: netQty + returQty, 
                    buyPrice: buyPrice, 
                    returQty: returQty 
                };
            });
            
            this.lastVendorTx = {
                invoice: notaDetail.invoice,
                date: new Date(notaDetail.time || Date.now()).toLocaleString('id-ID'), 
                supplier: notaDetail.supplier || 'Data Lama (Tanpa Nama)',
                cart: reconstructedCart,
                total: notaDetail.total,
                discount: notaDetail.discount,
                tambahan: notaDetail.tambahan,
                grandTotal: notaDetail.grandTotal,
                method: notaDetail.method,
                // Bersihkan cetakan dari kode rahasia agar tetap rapi
                notes: this.cleanNotes(notaDetail.keteranganManual)
            };
            this.isPrintingVendor = true;
            setTimeout(() => { window.print(); setTimeout(() => { this.isPrintingVendor = false; }, 3000); }, 500);
        },

        async deleteVendorNota(id, detailNota) {
            const namaSup = detailNota.supplier || 'Vendor';
            const sandi = prompt(`🔒 HAPUS NOTA VENDOR\nMasukkan PIN Admin untuk menghapus nota dari ${namaSup} dan mengembalikan stok:`); 
            if (!sandi) return;
            
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Salah.");
                
                if (!confirm(`⚠️ YAKIN HAPUS NOTA ${detailNota.invoice}?\nIni akan MENGHAPUS pengeluaran kas. Stok kue mohon dikurangi manual di Master Produk.`)) return;

                // 1. MENGIRIM NAMA KASIR KE SERVER
                const res = await fetch(`${SERVER_URL}/api/expenses/${id}?cashier=${encodeURIComponent(this.activeCashier)}`, { method: 'DELETE' });
                
                if ((await res.json()).success) { 
                    alert(`✅ Nota dan Pengeluaran Kas berhasil dihapus.\n\n⚠️ PENTING: Sistem tidak mengurangi stok kue secara otomatis. Silakan kurangi stok kue secara manual di menu Master Produk jika perlu.`); 
                    this.fetchReport(); 
                    // 2. MEREFRESH DATA CCTV
                    this.fetchAuditLogs(); 
                } else {
                    alert('Gagal menghapus nota vendor dari server.');
                }
            } catch (e) {
                alert('Gagal menghapus nota.');
            }
        },

        async deleteStockHistory(id) {
            const sandi = prompt(`🔒 BATALKAN STOK MASUK\nMasukkan PIN Admin untuk menghapus riwayat dan mengurangi stok kue di etalase:`); 
            if (!sandi) return;
            
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Salah.");
                
                if (!confirm(`⚠️ YAKIN MEMBATALKAN STOK INI?\nStok fisik produk ini di etalase akan otomatis dikurangi/ditarik kembali.`)) return;

                // 1. TAMBAHKAN INFO KASIR DI SINI
                const res = await fetch(`${SERVER_URL}/api/stock-history/${id}?cashier=${encodeURIComponent(this.activeCashier)}`, { method: 'DELETE' });
                
                if ((await res.json()).success) { 
                    alert(`✅ Berhasil! Riwayat penerimaan barang dihapus dan stok kue telah dikurangi.`); 
                    this.fetchReport(); 
                    this.fetchCatalog(); 
                    // 2. TAMBAHKAN PEMANGGIL CCTV DI SINI
                    this.fetchAuditLogs(); 
                } else {
                    alert('Gagal menghapus riwayat stok.');
                }
            } catch (e) {
                alert('Error saat menghapus riwayat stok.');
            }
        },

        async fetchReport() {
            try {
                let queryParam = `?period=${this.reportPeriod}`;
                if (this.reportPeriod === 'custom') { if (!this.startDate || !this.endDate) return alert('Isi Tanggal!'); queryParam += `&start=${this.startDate}&end=${this.endDate}`; }
                const resGlobal = await fetch(`${SERVER_URL}/api/reports${queryParam}`); if((await resGlobal.clone().json()).success) this.reportData = (await resGlobal.json()).data;
                const resItems = await fetch(`${SERVER_URL}/api/reports/items${queryParam}`); if((await resItems.clone().json()).success) this.itemReports = (await resItems.json()).data;
                
                // MENGAMBIL SALDO AWAL KHUSUS UNTUK TANGGAL YANG DIPILIH KASIR
                let tglTarget = new Date();
                if (this.reportPeriod === 'custom' && this.startDate) tglTarget = new Date(this.startDate);
                const strDate = tglTarget.getFullYear() + '-' + String(tglTarget.getMonth() + 1).padStart(2, '0') + '-' + String(tglTarget.getDate()).padStart(2, '0');
                this.saldoAwalLaci = parseInt(localStorage.getItem('saldo_laci_' + strDate)) || 0;
                
            } catch (error) {}
        },

        reprintTransaction(tx) {
            let reconstructedCart = [];
            
            if (tx.items) {
                const parts = tx.items.split(', ');
                reconstructedCart = parts.map(p => {
                    let name = p.trim();
                    let qty = 1;
                    const match = p.match(/(.*) \(x(\d+)\)/);
                    if (match) { name = match[1].trim(); qty = parseInt(match[2]); }
                    let foundProduct = this.products.find(prod => prod.name === name);
                    let price = foundProduct ? foundProduct.price : 0;
                    return { name: name, qty: qty, price: price };
                });
            }

            let isPkg = (tx.invoice && tx.invoice.startsWith('PKT-')) || this.isPaket(reconstructedCart);
            let isPoDP = tx.invoice && tx.invoice.startsWith('DP-');
            let totalQty = reconstructedCart.reduce((sum, i) => sum + (i.qty || 1), 0);

            this.lastTx = {
                invoice: tx.invoice + " (COPY)",
                date: new Date(tx.time).toLocaleString('id-ID'),
                cart: reconstructedCart,
                total: tx.total,
                cash: tx.total, 
                change: 0,
                isPackage: isPkg,
                method: tx.paymentMethod || 'Tunai',
                totalQty: totalQty,
                isPO: isPoDP,
                downPayment: isPoDP ? tx.total : 0,
                remaining: 0,
                shippingCost: 0
            };
            this.printReceipt();
        },

        async batalPiutang(invoice) {
            const sandi = prompt(`🔒 BATALKAN KASBON / PIUTANG\nMasukkan PIN Admin untuk menghapus piutang dari ${invoice.split(' [')[0]} dan mengembalikan stok ke etalase:`); 
            if (!sandi) return;
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Salah.");
                if (!confirm(`⚠️ YAKIN MENGHAPUS PIUTANG INI?\nStok kue di etalase akan otomatis ditarik kembali/ditambahkan.`)) return;

                const res = await fetch(`${SERVER_URL}/api/transactions/${invoice}`, { method: 'DELETE' });
                if ((await res.json()).success) { 
                    alert(`✅ Kasbon berhasil dibatalkan. Stok kue sudah dikembalikan.`); 
                    this.fetchPiutang(); this.fetchReport(); this.fetchCatalog();
                } else { alert('Gagal menghapus kasbon.'); }
            } catch (e) { alert('Error saat menghapus kasbon.'); }
        },

        async terimaPelunasan(invoice) {
            const namaPelanggan = invoice.split(' [')[0];
            
            // 1. Tanya Metode Pembayaran
            const method = prompt(`💰 TERIMA PELUNASAN KASBON\n\nPelanggan: ${namaPelanggan}\n\nDibayar menggunakan apa?\nKetik "1" untuk TUNAI\nKetik "2" untuk QRIS / Transfer`, '1');
            if (method === null) return; 
            const newMethod = method === '2' ? 'QRIS' : 'Tunai';

            // 2. Tanya Tanggal Pelunasan (Fitur Baru)
            const tglBayar = prompt(`📅 TANGGAL PELUNASAN\n\nKapan uang ini dibayarkan ke toko?\n(Gunakan format: YYYY-MM-DD, contoh: 2026-08-26)\n\nKosongkan kolom ini dan klik OK jika dibayar HARI INI:`, '');
            if (tglBayar === null) return;

            // 3. Tanya Keterangan Tambahan (Fitur Baru)
            const keterangan = prompt(`📝 KETERANGAN TAMBAHAN\n\nContoh: "Pelunasan nota tgl 24 oleh Pak Budi"\n\nKosongkan jika tidak ada catatan khusus:`, '');
            if (keterangan === null) return;

            const tglTampil = tglBayar.trim() !== '' ? tglBayar : 'Hari Ini';
            if (!confirm(`Tandai piutang ${namaPelanggan} LUNAS menggunakan ${newMethod.toUpperCase()}?\n\nTanggal Laporan: ${tglTampil}`)) return;

            try {
                // Menambahkan paymentDate dan notes untuk dikirim ke Server
                const payload = { 
                    paymentMethod: newMethod, 
                    paymentDate: tglBayar.trim() !== '' ? tglBayar : undefined, 
                    notes: keterangan.trim() !== '' ? keterangan : undefined 
                };
                
                const res = await fetch(`${SERVER_URL}/api/transactions/${invoice}/pay`, { 
                    method: 'PUT', 
                    headers: { 'Content-Type': 'application/json' }, 
                    body: JSON.stringify(payload) 
                });
                
                if ((await res.json()).success) { 
                    alert(`✅ BERHASIL! Piutang Lunas dan masuk laporan.`); 
                    if(this.currentTab === 'piutang') this.fetchPiutang(); 
                    if(this.currentTab === 'laporan') this.fetchReport(); 
                } else {
                    alert('Gagal memproses pelunasan ke server.');
                }
            } catch (e) { alert('Error koneksi ke server.'); }
        },

        printReceipt() { this.isPrintingReceipt = true; setTimeout(() => { window.print(); setTimeout(() => { this.isPrintingReceipt = false; }, 3000); }, 500); },
        printCatalog() { this.isPrintingCatalog = true; setTimeout(() => { window.print(); setTimeout(() => { this.isPrintingCatalog = false; }, 3000); }, 500); },

        async submitExpense() {
            if(!this.expDesc || !this.expAmount) return alert('Isi keterangan & nominal beban');
            
            // POLISI TIDUR: Mencegah Double Input untuk Nota Vendor Baru
            if (this.expCat === 'Pembayaran Vendor (Kue / Stok)') {
                if (!confirm('⚠️ STOP!\n\nApakah ini pembayaran untuk kue yang baru datang (stok masuk) hari ini?\n\n- JIKA YA: Klik BATAL (Cancel) dan gunakan menu Terima Barang.\n- JIKA BUKAN (Hanya bayar sisa utang lama): Klik OK untuk lanjut mencatat.')) return;
            }

            try {
                const payload = { category: this.expCat, description: this.expDesc, amount: this.expAmount, paymentMethod: this.expMethod };
                const res = await fetch(`${SERVER_URL}/api/expenses`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
                if((await res.json()).success) { alert('Tercatat!'); this.expDesc = ''; this.expAmount = ''; this.fetchReport(); }
            } catch(e) {}
        },

        async addSupplier() {
            const newName = prompt("🚚 TAMBAH VENDOR\n\nKetik nama Vendor / Supplier baru (Contoh: Titip Jajan, Mba Rini):");
            if (!newName || newName.trim() === "") return;

            this.isProcessing = true;
            try {
                const res = await fetch(`${SERVER_URL}/api/suppliers`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: newName.trim() })
                });
                const result = await res.json();
                if (result.success) {
                    alert(`✅ Vendor "${newName.trim()}" berhasil ditambahkan!`);
                    this.fetchOptions(); // Refresh daftar dropdown
                } else { 
                    alert('❌ Gagal menambah vendor!\n\nAlasan Database: ' + (result.message || 'Error Tidak Dikenal')); 
                }
            } catch (e) { alert('Error koneksi ke server.'); } 
            finally { this.isProcessing = false; }
        },

        async addCategory() {
            const newName = prompt("📁 TAMBAH KATEGORI\n\nKetik nama Kategori baru (Contoh: Kue Kering, Minuman Dingin):");
            if (!newName || newName.trim() === "") return;

            this.isProcessing = true;
            try {
                const res = await fetch(`${SERVER_URL}/api/categories`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: newName.trim() })
                });
                const result = await res.json();
                if (result.success) {
                    alert(`✅ Kategori "${newName.trim()}" berhasil ditambahkan!`);
                    this.fetchOptions(); // Refresh daftar kategori otomatis
                } else { 
                    alert('❌ Gagal menambah kategori!\n\nAlasan Database: ' + (result.message || 'Error Tidak Dikenal')); 
                }
            } catch (e) { alert('Error koneksi ke server.'); } 
            finally { this.isProcessing = false; }
        },

        async fetchOptions() {
            try {
                const res = await fetch(`${SERVER_URL}/api/options`); const data = await res.json();
                if (data.success) { 
                    this.options.categories = data.data.categories; 
                    this.options.suppliers = data.data.suppliers; 
                    this.updatePendingDrafts(); 
                }
            } catch(e) {}
        },

        async openAddProduct() {
            this.fetchOptions();
            this.newProduct = { name: '', categoryId: '', supplierId: '', buyPrice: '', sellPrice: '', stock: '', image: '' };
            this.showAddProductModal = true;
            setTimeout(() => { lucide.createIcons(); }, 10);
        },

        closeAddProduct() { this.showAddProductModal = false; },

        async submitProduct() {
            if (!this.newProduct.name || !this.newProduct.categoryId || !this.newProduct.supplierId || !this.newProduct.sellPrice) return alert('Lengkapi data wajib (*)');
            
            // SUNTIKAN OTOMATIS: Jika kolom stok dibiarkan kosong, otomatis ubah jadi 0 agar server tidak error
            if (this.newProduct.stock === '' || this.newProduct.stock === null || this.newProduct.stock === undefined) {
                this.newProduct.stock = 0;
            }

            this.isProcessing = true;
            try {
                const res = await fetch(`${SERVER_URL}/api/products`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.newProduct) });
                const result = await res.json();
                if (result.success) { alert('✅ Produk berhasil ditambahkan!'); this.closeAddProduct(); this.fetchCatalog(); } else { alert('Gagal.'); }
            } catch (e) {} finally { this.isProcessing = false; }
        },

        async openEditProduct(product) {
            // -- MULAI GEMBOK PIN ADMIN --
            const sandi = prompt("🔒 OTORISASI ADMIN\n\nMasukkan PIN Admin untuk mengubah nama atau harga produk:");
            if (!sandi) return;
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Admin salah.");
            } catch(e) { return alert("Gagal verifikasi PIN."); }
            // -- SELESAI GEMBOK --

            await this.fetchOptions();
            const cat = this.options.categories.find(c => c.name === product.category);
            this.editProductData = {
                id: product.id,
                name: product.name,
                categoryId: cat ? cat.id : '',
                supplierId: product.supplierId,
                buyPrice: product.buyPrice,
                sellPrice: product.price,
                image: product.image || ''
            };
            this.showEditProductModal = true;
            setTimeout(() => { lucide.createIcons(); }, 10);
        },

        closeEditProduct() { this.showEditProductModal = false; },

        async submitEditProduct() {
            if (!this.editProductData.name || !this.editProductData.categoryId || !this.editProductData.supplierId || !this.editProductData.sellPrice) return alert('Lengkapi data wajib (*)');
            this.isProcessing = true;
            try {
                const res = await fetch(`${SERVER_URL}/api/products/${this.editProductData.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.editProductData) });
                const result = await res.json();
                if (result.success) { 
                    alert('✅ Data produk berhasil diperbarui!'); 
                    this.closeEditProduct(); 
                    this.fetchCatalog(); 
                } else { alert('❌ Gagal mengupdate data di database.'); }
            } catch (e) {
                alert('Terjadi kesalahan sistem/server: ' + e.message + '\n\n(Kemungkinan Vercel sedang proses update, mohon tunggu 1-2 menit lalu coba lagi).');
            } finally { this.isProcessing = false; }
        },
        
        get totalProductTypes() { return this.products.filter(p => p.type === 'product').length; },
        get totalPhysicalStock() { return this.products.filter(p => p.type === 'product').reduce((sum, p) => sum + (p.stock > 0 ? p.stock : 0), 0); },
        get totalStockValue() { return this.products.filter(p => p.type === 'product').reduce((sum, p) => sum + (p.price * (p.stock > 0 ? p.stock : 0)), 0); },
        
        closeEditStock() { this.showEditStockModal = false; },

        async updateStock(product) {
            const sandi = prompt("🔒 Masukkan PIN Admin untuk mengubah stok:"); if (!sandi) return;
            const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
            if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Salah.");
            
            // Buka jendela baru dengan data produk yang diklik
            this.editStockData = { product: product, newStock: product.stock, reason: '', notes: '' };
            this.showEditStockModal = true;
            setTimeout(() => { lucide.createIcons(); }, 10);
        },

        async submitStockAdjustment() {
            if (this.editStockData.newStock === '' || this.editStockData.newStock === this.editStockData.product.stock) return;
            if (!this.editStockData.reason) return alert('Pilih alasan penyesuaian stok!');

            this.isProcessing = true;
            const diffQty = this.editStockData.newStock - this.editStockData.product.stock;
            const reasonText = this.editStockData.reason + (this.editStockData.notes ? ` (${this.editStockData.notes})` : '');

            try {
                // Kirim perubahan stok, nama kasir, beserta alasan lengkapnya ke server
                const res = await fetch(`${SERVER_URL}/api/products/${this.editStockData.product.id}/stock-v2?cashier=${encodeURIComponent(this.activeCashier)}&reason=${encodeURIComponent(reasonText)}`, { 
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newStock: this.editStockData.newStock }) 
                });
                
                if ((await res.json()).success) { 
                    if (diffQty > 0) { 
                        localStorage.setItem('last_restock_date_' + this.editStockData.product.id, new Date().toISOString()); 
                    } else if (diffQty < 0) {
                        this.fetchAuditLogs();
                    }
                    alert(`✅ Penyesuaian stok berhasil disimpan!`); 
                    this.closeEditStock();
                    this.fetchCatalog(); 
                } 
            } catch (e) { alert('Error koneksi saat ubah stok.'); }
            finally { this.isProcessing = false; }
        },
        
        async deleteTransaction(invoice) {
            const sandi = prompt(`🔒 HAPUS STRUK ${invoice}\nMasukkan PIN Admin:`); if (!sandi) return;
            const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
            if (!(await resPin.json()).success) return alert("❌ Akses ditolak!");
            if (!confirm(`⚠️ YAKIN INGIN MEMBATALKAN STRUK ${invoice}?`)) return;
            try {
                const res = await fetch(`${SERVER_URL}/api/transactions/${invoice}?cashier=${encodeURIComponent(this.activeCashier)}`, { method: 'DELETE' });
                if ((await res.json()).success) { alert(`Struk dihapus & stok dikembalikan.`); this.fetchReport(); this.fetchCatalog(); this.fetchAuditLogs(); } 
            } catch (e) {}
        },

        async deleteExpense(id) {
            const sandi = prompt(`🔒 HAPUS PENGELUARAN\nMasukkan PIN Admin:`); if (!sandi) return;
            const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
            if (!(await resPin.json()).success) return alert("❌ Akses ditolak!");
            if (!confirm(`⚠️ YAKIN INGIN MENGHAPUS PENGELUARAN INI?`)) return;
            try {
                const res = await fetch(`${SERVER_URL}/api/expenses/${id}?cashier=${encodeURIComponent(this.activeCashier)}`, { method: 'DELETE' });
                if ((await res.json()).success) { alert(`Pengeluaran dihapus.`); this.fetchReport(); this.fetchAuditLogs(); } 
            } catch (e) {}
        },

        // MULAI PASTE DARI SINI: FUNGSI MENU PENGATURAN
        async changeAdminPin() {
            if (!this.oldPin || !this.newPin) return alert('Isi PIN Lama dan PIN Baru!');
            if (this.newPin.length < 4) return alert('PIN minimal 4 angka.');
            try {
                const res = await fetch(`${SERVER_URL}/api/settings/update-pin`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ oldPin: this.oldPin, newPin: this.newPin })
                });
                const data = await res.json();
                if (data.success) {
                    alert('✅ PIN Admin berhasil diubah!');
                    this.oldPin = ''; this.newPin = '';
                } else {
                    alert('❌ Gagal! PIN Lama salah.');
                }
            } catch (e) { alert('Error koneksi ke server.'); }
        },

        async addCashier() {
            if (!this.newCashierName || !this.newCashierPin) return alert('Isi Nama dan PIN Kasir!');
            try {
                const res = await fetch(`${SERVER_URL}/api/cashiers`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: this.newCashierName, pin: this.newCashierPin })
                });
                if ((await res.json()).success) {
                    alert('✅ Kasir berhasil ditambah!');
                    this.newCashierName = ''; this.newCashierPin = '';
                    this.fetchCashiers();
                } else { 
                    alert('Gagal menambah kasir. PIN mungkin sudah dipakai oleh kasir lain.'); 
                }
            } catch(e) { alert('Error koneksi ke server.'); }
        },

        async deleteCashier(id, name) {
            const sandi = prompt(`🔒 HAPUS KASIR\nMasukkan PIN Admin untuk menghapus kasir ${name}:`); 
            if (!sandi) return;
            try {
                const resPin = await fetch(`${SERVER_URL}/api/settings/verify-pin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: sandi }) });
                if (!(await resPin.json()).success) return alert("❌ Akses ditolak! PIN Admin Salah.");

                if (!confirm(`Yakin ingin menghapus akses login untuk ${name}?`)) return;
                
                const res = await fetch(`${SERVER_URL}/api/cashiers/${id}`, { method: 'DELETE' });
                if ((await res.json()).success) {
                    alert(`✅ Akses kasir ${name} dicabut.`);
                    this.fetchCashiers();
                }
            } catch(e) { alert('Error koneksi ke server.'); }
        }
    }
}