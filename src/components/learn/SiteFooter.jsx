import React from 'react';
import { Link } from 'react-router-dom';
import { Phone, Instagram } from 'lucide-react';
import { BrandMark } from '../Header/Header';
import SocialLinks from '../../cms/SocialLinks';
import '../../styles/hub.css';

export default function SiteFooter() {
  return (
    <footer className="ap-scope ap-footer">
      <div className="ap-container ap-footer__grid">
        <div>
          <Link to="/" className="ap-brand ap-brand--light">
            <BrandMark size={30} />
            <span>Arya Pathshala</span>
          </Link>
          <p>Your Dreams, Our Guidance.<br />Dreams Find Wings Here.</p>
          <SocialLinks />
        </div>
        <div>
          <h4>Help</h4>
          <ul>
            <li><Link to="/contact" className="ap-footer-contact-row"><Phone size={18} aria-hidden="true" />Contact us</Link></li>
            <li><span className="ap-footer-contact-row" aria-disabled="true" title="Instagram link will be added later"><span className="ap-footer-instagram-icon"><Instagram size={15} aria-hidden="true" /></span>Instagram</span></li>
            <li><span className="ap-footer-contact-row" aria-disabled="true" title="Email address will be added later"><svg width="19" height="16" viewBox="0 0 24 20" aria-hidden="true"><path fill="#4285f4" d="M0 4l4 3v13H0z"/><path fill="#34a853" d="M20 7l4-3v16h-4z"/><path fill="#ea4335" d="M4 3l8 6 8-6v5l-8 6-8-6z"/><path fill="#c5221f" d="M0 1l4 2v5L0 5z"/><path fill="#fbbc04" d="M20 3l4-2v4l-4 3z"/></svg>Gmail</span></li>
            <li><Link to="/admin/login">Admin Login</Link></li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
