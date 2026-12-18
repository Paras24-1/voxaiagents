'use client'

import { useState, useEffect } from 'react'
import { X, Package, Search, Send, Loader2, Tag, RefreshCw } from 'lucide-react'
import { fetchWithAuth } from '@/lib/supabaseClient'
import { Product } from '@/types'

interface ProductPickerModalProps {
  isOpen: boolean
  onClose: () => void
  onSendProduct: (product: Product, messageText: string) => Promise<void>
}

export function formatProductMessage(product: Product): string {
  const lines: string[] = [`*${product.name}*`]
  if (product.model_name && product.model_name !== product.name) {
    lines.push(`Model: ${product.model_name}`)
  }
  if (product.price !== null && product.price !== undefined) {
    lines.push(`Price: $${product.price.toLocaleString()}`)
  }
  if (product.description) {
    lines.push('', product.description)
  }
  return lines.join('\n')
}

export default function ProductPickerModal({
  isOpen,
  onClose,
  onSendProduct
}: ProductPickerModalProps) {
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [caption, setCaption] = useState('')
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (isOpen) {
      fetchProducts()
      setSelectedProduct(null)
      setCaption('')
      setSearch('')
    }
  }, [isOpen])

  const fetchProducts = async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await fetchWithAuth('/api/products')
      const data = await res.json()
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to load products')
      }
      setProducts(Array.isArray(data) ? data : [])
    } catch (err: any) {
      setError(err.message || 'Failed to load products')
    } finally {
      setLoading(false)
    }
  }

  if (!isOpen) return null

  const filtered = products.filter(p => {
    const q = search.toLowerCase()
    return (
      p.name.toLowerCase().includes(q) ||
      (p.model_name && p.model_name.toLowerCase().includes(q)) ||
      (p.description && p.description.toLowerCase().includes(q))
    )
  })

  const handleSelect = (product: Product) => {
    setSelectedProduct(product)
    setCaption(formatProductMessage(product))
  }

  const handleSend = async () => {
    if (!selectedProduct || sending) return
    setSending(true)
    try {
      await onSendProduct(selectedProduct, caption.trim() || formatProductMessage(selectedProduct))
      onClose()
    } catch (err: any) {
      alert(err.message || 'Failed to send product')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between bg-gray-50/70 dark:bg-gray-900">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
              <Package className="w-4 h-4 text-emerald-500" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-gray-900 dark:text-white">
                Send Product
              </h3>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Select a product to send its image and details to this lead
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchProducts}
              disabled={loading}
              className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              title="Refresh products"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="p-3 border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products by name, model, or description..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 text-gray-800 dark:text-gray-200 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {/* Product List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-gray-50/40 dark:bg-gray-950/40">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-500 mb-2" />
              <span className="text-xs font-medium">Loading products...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-600 dark:text-red-400 text-center">
              {error}
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center text-gray-400">
              <Package className="w-8 h-8 opacity-40 mb-2" />
              <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                {search ? 'No products match your search' : 'No products in catalog yet'}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">
                {search ? 'Try a different keyword.' : 'Add products from the Products page first.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filtered.map((product) => {
                const isSelected = selectedProduct?.id === product.id
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleSelect(product)}
                    className={`text-left flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 ring-1 ring-emerald-500/40'
                        : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-emerald-500/40 hover:shadow-xs'
                    }`}
                  >
                    <div className="w-16 h-16 rounded-lg bg-gray-100 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 flex items-center justify-center overflow-hidden shrink-0">
                      {product.image_url ? (
                        <img
                          src={product.image_url}
                          alt={product.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Package className="w-6 h-6 text-gray-400 opacity-60" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-xs font-bold text-gray-900 dark:text-white line-clamp-1">
                          {product.name}
                        </h4>
                        {product.price !== null && (
                          <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 shrink-0">
                            ${product.price.toLocaleString()}
                          </span>
                        )}
                      </div>
                      {product.model_name && product.model_name !== product.name && (
                        <div className="flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">
                          <Tag className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                          <span className="truncate">{product.model_name}</span>
                        </div>
                      )}
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-2 mt-1 leading-snug">
                        {product.description || 'No description'}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Selected Product Preview & Send Footer */}
        {selectedProduct && (
          <div className="p-4 border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Message Preview {selectedProduct.image_url ? '(Image + Caption)' : '(Text)'}
              </span>
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                className="text-[11px] font-semibold text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
              >
                Clear selection
              </button>
            </div>

            <div className="flex gap-3 items-start">
              {selectedProduct.image_url && (
                <img
                  src={selectedProduct.image_url}
                  alt={selectedProduct.name}
                  className="w-16 h-16 rounded-xl object-cover border border-gray-200 dark:border-gray-800 shrink-0"
                />
              )}
              <textarea
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                rows={3}
                className="flex-1 text-xs p-2.5 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none leading-relaxed"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-800 text-xs font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSend}
                disabled={sending}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold shadow-sm flex items-center gap-1.5 transition-all cursor-pointer"
              >
                {sending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Sending...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Product</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
