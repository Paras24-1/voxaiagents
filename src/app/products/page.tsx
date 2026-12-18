'use client'

import { useState, useEffect, useRef } from 'react'
import { supabase, fetchWithAuth } from '@/lib/supabaseClient'
import {
  Search,
  Plus,
  Edit2,
  Trash2,
  Loader2,
  X,
  Package,
  Upload,
  DollarSign,
  AlertCircle,
  LayoutGrid,
  List,
  Link2,
  Tag
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import Sidebar from '@/components/Sidebar'
import { useOrg } from '@/contexts/OrgContext'
import { Product } from '@/types'

export const dynamic = 'force-dynamic'

export default function ProductsPage() {
  const { profile, loading: authLoading } = useOrg()
  const router = useRouter()

  useEffect(() => {
    if (!authLoading && !profile) router.push('/login')
  }, [profile, authLoading, router])

  if (authLoading || !profile) {
    return (
      <div className="h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
        <div className="w-10 h-10 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  return <ProductsContent />
}

function ProductsContent() {
  const { org } = useOrg()
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // View & search state
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')

  // Add/Edit drawer state
  const [showDrawer, setShowDrawer] = useState(false)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)

  // Form fields
  const [name, setName] = useState('')
  const [modelName, setModelName] = useState('')
  const [price, setPrice] = useState('')
  const [description, setDescription] = useState('')
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageUrlInput, setImageUrlInput] = useState('')

  // Image Upload state
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [saveLoading, setSaveLoading] = useState(false)

  // Delete modal state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleteLoading, setDeleteLoading] = useState(false)

  useEffect(() => {
    if (org?.id) {
      fetchProducts()
    }
  }, [org?.id])

  const fetchProducts = async () => {
    try {
      setLoading(true)
      setError(null)
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''
      const res = await fetch('/api/products', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      setProducts(data)
    } catch (err: any) {
      setError(err.message || 'Failed to fetch products')
    } finally {
      setLoading(false)
    }
  }

  const openAddDrawer = () => {
    setEditingProduct(null)
    setName('')
    setModelName('')
    setPrice('')
    setDescription('')
    setImageUrl(null)
    setImageUrlInput('')
    setShowDrawer(true)
  }

  const openEditDrawer = (product: Product) => {
    setEditingProduct(product)
    setName(product.name)
    setModelName(product.model_name && product.model_name !== product.name ? product.model_name : '')
    setPrice(product.price !== null ? String(product.price) : '')
    setDescription(product.description || '')
    setImageUrl(product.image_url)
    setImageUrlInput(product.image_url || '')
    setShowDrawer(true)
  }

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    try {
      setUploading(true)
      const formData = new FormData()
      formData.append('file', file)

      const res = await fetchWithAuth('/api/upload', {
        method: 'POST',
        body: formData,
      })

      const data = await res.json().catch(() => null)

      if (!res.ok) {
        throw new Error(data?.error || `Upload failed with status ${res.status}`)
      }

      const uploadedUrl = data?.url || null
      setImageUrl(uploadedUrl)
      setImageUrlInput(uploadedUrl || '')
    } catch (err: any) {
      console.error('Product image upload error:', err)
      alert(err.message || 'Image upload failed')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return

    try {
      setSaveLoading(true)
      const resolvedImage = imageUrl || imageUrlInput.trim() || null
      const payload = {
        name: name.trim(),
        model_name: modelName.trim() || name.trim(),
        price: price ? parseFloat(price) : null,
        description: description.trim() || null,
        image_url: resolvedImage
      }

      const method = editingProduct ? 'PATCH' : 'POST'
      const url = editingProduct ? `/api/products/${editingProduct.id}` : '/api/products'

      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      })

      const data = await res.json()
      if (data.error) throw new Error(data.error)

      setShowDrawer(false)
      fetchProducts()
    } catch (err: any) {
      alert(err.message || 'Failed to save product')
    } finally {
      setSaveLoading(false)
    }
  }

  const handleDelete = async () => {
    if (!confirmDeleteId) return

    try {
      setDeleteLoading(true)
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token || ''

      const res = await fetch(`/api/products/${confirmDeleteId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)

      setConfirmDeleteId(null)
      fetchProducts()
    } catch (err: any) {
      alert(err.message || 'Failed to delete product')
    } finally {
      setDeleteLoading(false)
    }
  }

  const filteredProducts = products.filter(p => {
    const q = search.toLowerCase()
    return (
      p.name.toLowerCase().includes(q) ||
      (p.model_name && p.model_name.toLowerCase().includes(q)) ||
      (p.description && p.description.toLowerCase().includes(q))
    )
  })

  return (
    <div className="h-[100dvh] pb-safe flex flex-col overflow-hidden bg-gray-50 dark:bg-gray-950">
      {/* Top Header */}
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 pt-safe px-3 md:px-6 py-3 md:py-4 shrink-0 shadow-sm z-10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 md:gap-4 min-w-0">
          <Sidebar />
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm md:text-base font-extrabold text-gray-900 dark:text-white tracking-tight truncate">
                  Products Catalog
                </h1>
                {!loading && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 shrink-0">
                    {products.length}
                  </span>
                )}
              </div>
              <p className="hidden sm:block text-[11px] text-gray-500 dark:text-gray-400 truncate">
                Manage products & share them directly in customer chats
              </p>
            </div>
          </div>
        </div>

        <button
          onClick={openAddDrawer}
          className="flex items-center gap-1.5 md:gap-2 py-2 px-3 md:px-4 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm shadow-emerald-500/20 transition-all shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span className="hidden sm:inline">Add Product</span>
          <span className="sm:hidden">Add</span>
        </button>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 overflow-y-auto p-3 md:p-6 pb-24 md:pb-8 space-y-5">
        {/* Toolbar: Search + View Mode */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="w-full sm:max-w-md relative select-none">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search products by name, model, or description..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-9 py-2.5 text-xs rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 self-end sm:self-auto p-1 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-sm">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-emerald-500 text-white shadow-xs'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
              title="Grid view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden md:inline px-0.5">Grid</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-emerald-500 text-white shadow-xs'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
              }`}
              title="List view"
            >
              <List className="w-3.5 h-3.5" />
              <span className="hidden md:inline px-0.5">List</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-4 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-2xl flex items-center gap-3 text-red-700 dark:text-red-400 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <p className="font-semibold">{error}</p>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 rounded-2xl p-4 space-y-4 animate-pulse">
                <div className="w-full h-44 bg-gray-200 dark:bg-gray-800 rounded-xl" />
                <div className="h-4 bg-gray-200 dark:bg-gray-800 rounded w-3/4" />
                <div className="h-3 bg-gray-200 dark:bg-gray-800 rounded w-1/3" />
                <div className="h-3 bg-gray-200 dark:bg-gray-800 rounded w-full" />
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center select-none bg-white dark:bg-gray-900/50 border border-dashed border-gray-200 dark:border-gray-800 rounded-3xl">
            <div className="w-16 h-16 rounded-2xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex items-center justify-center mb-4 shadow-sm text-gray-400">
              <Package className="w-8 h-8 opacity-50" />
            </div>
            <h3 className="text-sm font-extrabold text-gray-900 dark:text-white">
              {search ? 'No matching products' : 'No products added yet'}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-xs">
              {search
                ? 'Try adjusting your search terms or clearing the filter.'
                : 'Add your products with images, prices, and descriptions so you can send them directly in WhatsApp chats.'}
            </p>
            {!search && (
              <button
                onClick={openAddDrawer}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold shadow-sm transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add First Product
              </button>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {filteredProducts.map((product) => (
              <div
                key={product.id}
                className="group relative flex flex-col border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 rounded-2xl overflow-hidden shadow-sm hover:shadow-md hover:border-emerald-500/40 transition-all duration-200"
              >
                {/* Image Frame */}
                <div className="relative w-full h-44 bg-gray-100 dark:bg-gray-950 flex items-center justify-center overflow-hidden border-b border-gray-100 dark:border-gray-800">
                  {product.image_url ? (
                    <img
                      src={product.image_url}
                      alt={product.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="flex flex-col items-center gap-1.5 text-gray-300 dark:text-gray-700">
                      <Package className="w-10 h-10 opacity-70" />
                      <span className="text-[10px] font-semibold">No image</span>
                    </div>
                  )}

                  {/* Price Badge */}
                  {product.price !== null && (
                    <span className="absolute bottom-2.5 left-2.5 text-[11px] font-extrabold bg-gray-900/85 text-white backdrop-blur-sm px-2.5 py-1 rounded-lg shadow-sm">
                      ${product.price.toLocaleString()}
                    </span>
                  )}

                  {/* Action Controls (always visible on touch/mobile, hover on desktop) */}
                  <div className="absolute top-2.5 right-2.5 flex gap-1.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity select-none">
                    <button
                      onClick={() => openEditDrawer(product)}
                      className="p-2 rounded-xl bg-white/95 dark:bg-gray-900/95 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-emerald-500 shadow-sm transition-colors cursor-pointer"
                      title="Edit Product"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setConfirmDeleteId(product.id)}
                      className="p-2 rounded-xl bg-white/95 dark:bg-gray-900/95 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-red-500 shadow-sm transition-colors cursor-pointer"
                      title="Delete Product"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Meta details */}
                <div className="flex-1 flex flex-col p-4">
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <h3 className="text-sm font-bold text-gray-900 dark:text-white leading-snug line-clamp-1" title={product.name}>
                      {product.name}
                    </h3>
                  </div>
                  {product.model_name && product.model_name !== product.name && (
                    <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-gray-500 dark:text-gray-400 mb-1.5">
                      <Tag className="w-3 h-3 text-emerald-500" />
                      <span className="truncate">{product.model_name}</span>
                    </div>
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed line-clamp-3 flex-1">
                    {product.description || 'No description provided.'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden shadow-sm divide-y divide-gray-100 dark:divide-gray-800">
            {filteredProducts.map((product) => (
              <div
                key={product.id}
                className="flex items-center gap-4 p-3.5 md:p-4 hover:bg-gray-50/80 dark:hover:bg-gray-800/40 transition-colors"
              >
                <div className="w-16 h-16 rounded-xl bg-gray-100 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 flex items-center justify-center overflow-hidden shrink-0">
                  {product.image_url ? (
                    <img src={product.image_url} alt={product.name} className="w-full h-full object-cover" />
                  ) : (
                    <Package className="w-6 h-6 text-gray-400 opacity-60" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                      {product.name}
                    </h3>
                    {product.model_name && product.model_name !== product.name && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                        {product.model_name}
                      </span>
                    )}
                    {product.price !== null && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/50">
                        ${product.price.toLocaleString()}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 line-clamp-2 mt-1">
                    {product.description || 'No description provided.'}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => openEditDrawer(product)}
                    className="p-2 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-500 hover:text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer"
                    title="Edit Product"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setConfirmDeleteId(product.id)}
                    className="p-2 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                    title="Delete Product"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Drawer Overlay for Add/Edit Form */}
      {showDrawer && (
        <div className="fixed inset-0 z-50 overflow-hidden select-none">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => setShowDrawer(false)} />

          <div className="absolute top-0 right-0 bottom-0 w-full max-w-md bg-white dark:bg-gray-950 border-l border-gray-200 dark:border-gray-800 shadow-2xl flex flex-col justify-between transform transition-transform duration-300">
            {/* Header */}
            <div className="p-5 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between bg-gray-50 dark:bg-gray-900">
              <div>
                <h2 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">
                  {editingProduct ? 'Edit Catalog Product' : 'Add New Product'}
                </h2>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mt-0.5">
                  Scope: {org?.name || 'Standard Tenant'}
                </p>
              </div>
              <button
                onClick={() => setShowDrawer(false)}
                className="p-1.5 rounded-xl border border-gray-200 dark:border-gray-800 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Product Name */}
              <div className="flex flex-col space-y-1.5">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  Product Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Osmo Qnox Alkaline RO"
                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white dark:focus:bg-gray-900 transition-all font-semibold"
                />
              </div>

              {/* Model / Variant + Price */}
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col space-y-1.5">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Model / SKU
                  </label>
                  <div className="relative">
                    <Tag className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                    <input
                      type="text"
                      value={modelName}
                      onChange={(e) => setModelName(e.target.value)}
                      placeholder="Optional"
                      className="w-full pl-8 pr-3 py-2.5 text-xs rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all font-semibold"
                    />
                  </div>
                </div>

                <div className="flex flex-col space-y-1.5">
                  <label className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Price
                  </label>
                  <div className="relative">
                    <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={price}
                      onChange={(e) => setPrice(e.target.value)}
                      placeholder="0.00"
                      className="w-full pl-8 pr-3 py-2.5 text-xs rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all font-semibold"
                    />
                  </div>
                </div>
              </div>

              {/* Description */}
              <div className="flex flex-col space-y-1.5">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  Product Details & Description
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Provide detailed features, specs, warranty, or offer details..."
                  rows={4}
                  className="w-full text-xs px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all resize-none font-medium leading-relaxed"
                />
              </div>

              {/* Image Upload or URL */}
              <div className="flex flex-col space-y-2">
                <label className="text-[10px] font-extrabold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  Product Image
                </label>

                {imageUrl ? (
                  <div className="relative w-full h-44 bg-gray-50 dark:bg-gray-900 rounded-xl overflow-hidden border border-gray-200 dark:border-gray-800 flex items-center justify-center">
                    <img src={imageUrl} alt="Uploaded product" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl(null)
                        setImageUrlInput('')
                      }}
                      className="absolute top-2 right-2 p-1.5 bg-red-500 hover:bg-red-600 rounded-lg text-white shadow-md transition-colors cursor-pointer"
                      title="Remove image"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full h-40 bg-gray-50 hover:bg-gray-100/70 dark:bg-gray-900/50 dark:hover:bg-gray-900 border-2 border-dashed border-gray-200 dark:border-gray-800 rounded-2xl flex flex-col items-center justify-center gap-2 cursor-pointer transition-all hover:border-emerald-500/40"
                  >
                    {uploading ? (
                      <Loader2 className="w-6 h-6 text-emerald-500 animate-spin" />
                    ) : (
                      <>
                        <Upload className="w-6 h-6 text-gray-400" />
                        <span className="text-[11px] text-gray-600 dark:text-gray-300 font-bold">Upload Product Image</span>
                        <span className="text-[10px] text-gray-400 font-medium">PNG, JPG, WEBP up to 5MB</span>
                      </>
                    )}
                  </div>
                )}

                <div className="relative pt-1">
                  <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                  <input
                    type="url"
                    value={imageUrlInput}
                    onChange={(e) => {
                      setImageUrlInput(e.target.value)
                      setImageUrl(e.target.value.trim() || null)
                    }}
                    placeholder="Or paste an image URL (https://...)"
                    className="w-full pl-8 pr-3 py-2 text-[11px] rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 text-gray-700 dark:text-gray-300 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleImageUpload}
                  accept="image/*"
                  className="hidden"
                  disabled={uploading}
                />
              </div>
            </form>

            {/* Footer */}
            <div className="p-5 border-t border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 flex gap-3">
              <button
                type="button"
                onClick={() => setShowDrawer(false)}
                className="flex-1 py-3 border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300 rounded-xl text-xs font-bold hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saveLoading || uploading || !name.trim()}
                className="flex-1 py-3 bg-emerald-500 hover:bg-emerald-600 active:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {saveLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  'Save Product'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm select-none">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-3xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-2xl bg-red-50 dark:bg-red-950/50 flex items-center justify-center text-red-500 border border-red-200/40 dark:border-red-900/40">
                <Trash2 className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-extrabold text-gray-900 dark:text-white tracking-tight">Delete Product?</h3>
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400 font-medium leading-relaxed">
              Are you sure you want to delete this product? This action will permanently remove it from the catalog database. This cannot be undone.
            </p>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="flex-1 py-2.5 border border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300 rounded-xl text-xs font-bold hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleteLoading}
                className="flex-1 py-2.5 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {deleteLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  'Yes, Delete'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
